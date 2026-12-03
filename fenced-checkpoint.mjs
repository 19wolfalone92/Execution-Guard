// AGW14 protected preview checkpoint namespace. No external Git write grant.
// Session capabilities are minted by the server, stored only as SHA-256, never
// included in status. Owner OAuth remains mandatory; distinct OAuth identities
// are NOT implied by distinct session capabilities.
import {createHash,randomUUID} from 'node:crypto';
import * as W from './writer-witness.mjs';
import {GIT_DDL} from './git-intent.mjs';
import {inspectSchema} from './schema-identity.mjs';
import {PROJECT_FENCE_DDL,encodeProjectMutation,reservedProjectMutation} from './fenced-project.mjs';
export const protectedProject=p=>typeof p==='string'&&(p.startsWith('eg-fenced-')||p==='execution-guard-admin-gateway');
export const pilotResultProject=p=>typeof p==='string'&&p.startsWith('eg-fenced-pilot-');
const hash=s=>createHash('sha256').update(s).digest('hex');
const name=s=>typeof s==='string'&&/^[a-zA-Z0-9_-]{1,64}$/.test(s);
const h=s=>typeof s==='string'&&/^[a-f0-9]{40}$/.test(s);
const n=x=>Number.isSafeInteger(x)&&x>=0;
const cap=s=>typeof s==='string'&&/^[a-f0-9-]{36}$/.test(s);
const prep=(db,sql,args=[])=>db.prepare(sql).bind(...args);
const protectedSQL="(NEW.project GLOB 'eg-fenced-*' OR NEW.project='execution-guard-admin-gateway')";
const oldProtectedSQL="(OLD.project GLOB 'eg-fenced-*' OR OLD.project='execution-guard-admin-gateway')";
const witnessSQL="EXISTS(SELECT 1 FROM eg_writer_lease w WHERE w.owner=NEW.owner AND w.project=NEW.project AND w.event='commit' AND w.revoked=1 AND w.revision=NEW.revision AND w.last_payload=NEW.value)";
const ddl="CREATE TABLE IF NOT EXISTS eg_checkpoints (owner TEXT NOT NULL,project TEXT NOT NULL,revision INTEGER NOT NULL CHECK(revision>0),value TEXT NOT NULL,updated_at TEXT NOT NULL,PRIMARY KEY(owner,project))";
// Explicit maintenance only, after preview identity, backup and quota checks.
// No DDL in request or scheduler paths.
export const FENCED_DDL=Object.freeze([ddl,...PROJECT_FENCE_DDL,
 "CREATE TRIGGER IF NOT EXISTS eg_fenced_insert_guard BEFORE INSERT ON eg_checkpoints WHEN "+protectedSQL+" AND (NEW.revision<>1 OR NOT "+witnessSQL+") BEGIN SELECT RAISE(ABORT,'fencing_required'); END",
 "CREATE TRIGGER IF NOT EXISTS eg_fenced_update_guard BEFORE UPDATE ON eg_checkpoints WHEN ("+protectedSQL+" OR "+oldProtectedSQL+") AND (NEW.owner IS NOT OLD.owner OR NEW.project IS NOT OLD.project OR NEW.revision<>OLD.revision+1 OR NOT "+witnessSQL+") BEGIN SELECT RAISE(ABORT,'fencing_required'); END",
 "CREATE TRIGGER IF NOT EXISTS eg_fenced_projection AFTER UPDATE ON eg_writer_lease WHEN NEW.event='commit' AND NEW.last_delivery IS NOT OLD.last_delivery AND (NEW.project GLOB 'eg-fenced-*' OR NEW.project='execution-guard-admin-gateway') BEGIN INSERT INTO eg_checkpoints(owner,project,revision,value,updated_at) SELECT NEW.owner,NEW.project,NEW.revision,NEW.last_payload,strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE OLD.revision=0; UPDATE eg_checkpoints SET revision=NEW.revision,value=NEW.last_payload,updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE owner=NEW.owner AND project=NEW.project AND revision=OLD.revision AND OLD.revision>0; SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM eg_checkpoints c WHERE c.owner=NEW.owner AND c.project=NEW.project AND c.revision=NEW.revision AND c.value=NEW.last_payload) THEN RAISE(ABORT,'checkpoint_projection_conflict') END; END",
 "CREATE TRIGGER IF NOT EXISTS eg_fenced_delete_guard BEFORE DELETE ON eg_checkpoints WHEN OLD.project GLOB 'eg-fenced-*' OR OLD.project='execution-guard-admin-gateway' BEGIN SELECT RAISE(ABORT,'fencing_required'); END"
 ]);
export async function initializeFencedCheckpoint(db){
 const before=await inspectSchema(db,[...W.WRITER_DDL,...FENCED_DDL],{partial:true,optional:GIT_DDL});if(!before.ok)return false;
 await W.initializeWriterWitness(db);
 for(const sql of FENCED_DDL)await prep(db,sql).run();
 return fencedReady(db);
}
async function fencedReady(db){return (await inspectSchema(db,[...W.WRITER_DDL,...FENCED_DDL],{optional:GIT_DDL})).ok;}
const checkpoint=(db,k)=>prep(db,'SELECT revision,value,updated_at FROM eg_checkpoints WHERE owner=? AND project=?',[k.owner,k.project]).first();
const publicLease=r=>r?{generation:r.generation,fencing_token:r.generation,executor:r.executor,task:r.task,head:r.head,revision:r.revision,expires:r.expires,revoked:!!r.revoked}:null;
const deny=()=>({status:'DENIED'});
export async function fencedCall(db,owner,op,a,pinnedHead,now=Date.now()){
 if(!protectedProject(a?.project)||!h(pinnedHead)||!n(now)||!await fencedReady(db))return deny();
 const k={owner,project:a.project}, stored=await checkpoint(db,k);
 if(op==='fenced_status'){const r=await W.readWriter(db,k);return {status:'OBSERVED',checkpoint_revision:stored?.revision??0,lease:publicLease(r)};}
 // Explicit trusted owner revocation. Not a claim that external work stopped.
 if(op==='fenced_revoke'){
  if(a.expected_head!==pinnedHead||!n(a.expected_revision)||!n(a.generation)||a.generation<1)return deny();
  const r=await prep(db,"UPDATE eg_writer_lease SET revoked=1,expires=0,event='revoke' WHERE owner=? AND project=? AND head=? AND revision=? AND generation=? AND revoked=0 RETURNING *",[owner,a.project,pinnedHead,a.expected_revision,a.generation]).first();
  return r?{status:'REVOKED',lease:publicLease(r)}:deny();
 }
 if(!name(a.executor)||!name(a.task)||a.expected_head!==pinnedHead||!n(a.expected_revision))return deny();
 if(op==='fenced_acquire'){
  if(a.expected_revision!==(stored?.revision??0))return deny();
  await W.provisionWriter(db,k,pinnedHead,a.expected_revision);
  const capability=randomUUID();
  const r=await W.acquireWriter(db,{...k,executor:a.executor,task:a.task,lease_id:hash(capability),expected_head:pinnedHead,expected_revision:a.expected_revision},now,60000);
  return r?{status:'ACQUIRED',lease:publicLease(r),lease_id:capability}:deny();
 }
 if(!cap(a.lease_id)||!n(a.generation)||a.generation<1||a.fencing_token!==a.generation)return deny();
 const holder={...k,executor:a.executor,task:a.task,lease_id:hash(a.lease_id),generation:a.generation,expected_head:a.expected_head,expected_revision:a.expected_revision,enforce_db_clock:true};
 if(op==='fenced_heartbeat'){const r=await W.heartbeatWriter(db,holder,now,60000);return r?{status:'RENEWED',lease:publicLease(r)}:deny();}
 if(op==='fenced_release'){const r=await W.revokeWriter(db,holder,now);return r?{status:'RELEASED',lease:publicLease(r)}:deny();}
 if(op==='fenced_commit'||op==='fenced_project_commit'){
  const value=op==='fenced_project_commit'?encodeProjectMutation(a):a.value;
  if(!name(a.operation_id)||typeof value!=='string'||Buffer.byteLength(value)>4096||(op==='fenced_commit'&&reservedProjectMutation(value)))return deny();
  let r;try{r=await W.commitWriterResult(db,holder,now,a.operation_id,pinnedHead,value);}catch(e){if(String(e).includes('project_revision_conflict'))return deny();throw e;}
  if(!r.receipt)return deny();
  const saved=await checkpoint(db,k);
  if(r.status==='COMMITTED'&&(!saved||saved.revision!==r.receipt.revision||saved.value!==value))return {status:'RECONCILE_REQUIRED'};
  return {status:r.status,revision:r.receipt.revision,head:r.receipt.head,sha256:r.receipt.digest,operation_id:a.operation_id,...(op==='fenced_project_commit'?{project_revision:a.expected_project_revision+1}:{})};
 }
 return deny();
}
