// AGW13 isolated D1 witness. Internal trusted server calls ONLY. No MCP route,
// external Git mutation or claim of cross-provider atomicity. Caller authenticates
// owner/executor and derives time from the server, not from an untrusted request.
import {createHash} from 'node:crypto';
const hash=x=>createHash('sha256').update(x).digest('hex');
const name=x=>typeof x==='string'&&/^[a-zA-Z0-9_-]{1,80}$/.test(x);
const head=x=>typeof x==='string'&&/^[a-f0-9]{40}$/.test(x);
const num=x=>Number.isSafeInteger(x)&&x>=0;
const clock=(now,ttl=0)=>num(now)&&num(ttl)&&ttl<=300000&&Number.isSafeInteger(now+ttl);
const key=x=>x&&name(x.owner)&&name(x.project);
const identity=x=>key(x)&&name(x.executor)&&name(x.task)&&name(x.lease_id)&&num(x.generation)&&x.generation>0&&head(x.expected_head)&&num(x.expected_revision);
const prep=(db,sql,args=[])=>db.prepare(sql).bind(...args);
const select=(db,k)=>prep(db,'SELECT * FROM eg_writer_lease WHERE owner=? AND project=?',[k.owner,k.project]).first();
export const WRITER_DDL=Object.freeze([
 "CREATE TABLE IF NOT EXISTS eg_writer_lease(owner TEXT NOT NULL,project TEXT NOT NULL,head TEXT NOT NULL,revision INTEGER NOT NULL,generation INTEGER NOT NULL DEFAULT 0,executor TEXT,task TEXT,lease_id TEXT,expires INTEGER NOT NULL DEFAULT 0,revoked INTEGER NOT NULL DEFAULT 1,event TEXT NOT NULL,last_delivery TEXT,last_payload TEXT,last_digest TEXT,PRIMARY KEY(owner,project))",
 "CREATE TABLE IF NOT EXISTS eg_writer_audit(seq INTEGER PRIMARY KEY,owner TEXT NOT NULL,project TEXT NOT NULL,generation INTEGER NOT NULL,revision INTEGER NOT NULL,executor TEXT,task TEXT,lease_id TEXT,expires INTEGER NOT NULL,revoked INTEGER NOT NULL,event TEXT NOT NULL,head TEXT NOT NULL)",
 "CREATE TABLE IF NOT EXISTS eg_writer_receipt(owner TEXT NOT NULL,project TEXT NOT NULL,delivery TEXT NOT NULL,generation INTEGER NOT NULL,executor TEXT NOT NULL,task TEXT NOT NULL,lease_id TEXT NOT NULL,previous_head TEXT NOT NULL,previous_revision INTEGER NOT NULL,head TEXT NOT NULL,revision INTEGER NOT NULL,payload TEXT NOT NULL,digest TEXT NOT NULL,PRIMARY KEY(owner,project,delivery))",
 "CREATE TRIGGER IF NOT EXISTS eg_writer_audit_insert AFTER INSERT ON eg_writer_lease BEGIN INSERT INTO eg_writer_audit(owner,project,generation,revision,executor,task,lease_id,expires,revoked,event,head) VALUES(NEW.owner,NEW.project,NEW.generation,NEW.revision,NEW.executor,NEW.task,NEW.lease_id,NEW.expires,NEW.revoked,NEW.event,NEW.head); END",
 "CREATE TRIGGER IF NOT EXISTS eg_writer_audit_update AFTER UPDATE ON eg_writer_lease BEGIN INSERT INTO eg_writer_audit(owner,project,generation,revision,executor,task,lease_id,expires,revoked,event,head) VALUES(NEW.owner,NEW.project,NEW.generation,NEW.revision,NEW.executor,NEW.task,NEW.lease_id,NEW.expires,NEW.revoked,NEW.event,NEW.head); END",
 "CREATE TRIGGER IF NOT EXISTS eg_writer_delivery AFTER UPDATE ON eg_writer_lease WHEN NEW.last_delivery IS NOT OLD.last_delivery AND NEW.event='commit' BEGIN INSERT INTO eg_writer_receipt VALUES(NEW.owner,NEW.project,NEW.last_delivery,NEW.generation,NEW.executor,NEW.task,NEW.lease_id,OLD.head,OLD.revision,NEW.head,NEW.revision,NEW.last_payload,NEW.last_digest); END"
 ]);
export async function initializeWriterWitness(db){for(const sql of WRITER_DDL)await prep(db,sql).run();}
// Initial identity is trusted reconciliation, not a way to reset an existing row.
export async function provisionWriter(db,k,expectedHead,revision){
 if(!key(k)||!head(expectedHead)||!num(revision))throw Error('invalid_scope');
 return prep(db,"INSERT INTO eg_writer_lease(owner,project,head,revision,event) VALUES(?,?,?,?,'provision') ON CONFLICT DO NOTHING RETURNING *",[k.owner,k.project,expectedHead,revision]).first();
}
export async function readWriter(db,k){if(!key(k))throw Error('invalid_scope');return select(db,k);}
export async function acquireWriter(db,k,now,ttl){
 if(!key(k)||!name(k.executor)||!name(k.task)||!name(k.lease_id)||!head(k.expected_head)||!num(k.expected_revision)||!clock(now,ttl)||ttl<1)throw Error('invalid_acquire');
 // No acknowledgement of a lost acquire can be used as permission to act.
 // The client must reconcile the authoritative row; a new generation fences it.
 return prep(db,"UPDATE eg_writer_lease SET generation=generation+1,executor=?,task=?,lease_id=?,expires=?,revoked=0,event='acquire' WHERE owner=? AND project=? AND head=? AND revision=? AND generation<9007199254740991 AND (revoked=1 OR expires<=?) RETURNING *",[k.executor,k.task,k.lease_id,now+ttl,k.owner,k.project,k.expected_head,k.expected_revision,now]).first();
}
const guard="owner=? AND project=? AND executor=? AND task=? AND lease_id=? AND generation=? AND head=? AND revision=? AND revoked=0 AND expires>?";
const dbClock=" AND expires>CAST((julianday('now')-2440587.5)*86400000 AS INTEGER)";
const guardAt=k=>guard+(k.enforce_db_clock===true?dbClock:'');
const args=(k,now)=>[k.owner,k.project,k.executor,k.task,k.lease_id,k.generation,k.expected_head,k.expected_revision,now];
export async function heartbeatWriter(db,k,now,ttl){
 if(!identity(k)||!clock(now,ttl)||ttl<1)throw Error('invalid_heartbeat');
 // No write for an unchanged expiry; stale or expired holder gets no grant.
 const r=await prep(db,"UPDATE eg_writer_lease SET expires=?,event='heartbeat' WHERE "+guardAt(k)+" AND expires<? RETURNING *",[now+ttl,...args(k,now),now+ttl]).first();
 return r??null;
}
// Explicit trusted owner revocation. Never accept a stale generation/revision.
export async function revokeWriter(db,k,now){
 if(!identity(k)||!clock(now))throw Error('invalid_revoke');
 return prep(db,"UPDATE eg_writer_lease SET revoked=1,expires=0,event='revoke' WHERE "+guardAt(k)+" RETURNING *",args(k,now)).first();
}
const receipt=(db,k,delivery)=>prep(db,'SELECT * FROM eg_writer_receipt WHERE owner=? AND project=? AND delivery=?',[k.owner,k.project,delivery]).first();
function same(r,k,delivery,newHead,payload,digest){
 return r&&r.delivery===delivery&&r.generation===k.generation&&r.executor===k.executor&&r.task===k.task&&r.lease_id===k.lease_id&&r.previous_head===k.expected_head&&r.previous_revision===k.expected_revision&&r.head===newHead&&r.payload===payload&&r.digest===digest&&hash(r.payload)===digest;
}
// Atomic same-database mutation and immutable receipt/audit via triggers. This
// is NOT a grant for a GitHub POST or for an unguarded legacy checkpoint write.
export async function commitWriterResult(db,k,now,delivery,newHead,payload){
 if(!identity(k)||!clock(now)||!name(delivery)||!head(newHead)||typeof payload!=='string'||Buffer.byteLength(payload)>4096)throw Error('invalid_delivery');
 const digest=hash(payload),previous=await receipt(db,k,delivery);
 if(previous)return same(previous,k,delivery,newHead,payload,digest)?{status:'DEDUPLICATED',receipt:previous}: {status:'DENIED'};
 const row=await prep(db,"UPDATE eg_writer_lease SET head=?,revision=revision+1,revoked=1,expires=0,event='commit',last_delivery=?,last_payload=?,last_digest=? WHERE "+guardAt(k)+" AND revision<9007199254740991 AND NOT EXISTS(SELECT 1 FROM eg_writer_receipt r WHERE r.owner=eg_writer_lease.owner AND r.project=eg_writer_lease.project AND r.delivery=?) RETURNING *",[newHead,delivery,payload,digest,...args(k,now),delivery]).first();
 const observed=await receipt(db,k,delivery);
 if(!same(observed,k,delivery,newHead,payload,digest))return {status:'DENIED'};
 return {status:row?'COMMITTED':'DEDUPLICATED',receipt:observed};
}
