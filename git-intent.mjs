// AGW14 cross-provider intent protocol. No public route, credentials, or
// live write adapter. Only trusted, separately authorized internal callers.
// Provider's atomic beforeOid protects the ref, NOT a D1+GitHub transaction.
import {createHash} from 'node:crypto';
const hash=x=>createHash('sha256').update(x).digest('hex');
const hex=x=>typeof x==='string'&&/^[a-f0-9]{40}$/.test(x)&&x!=='0'.repeat(40);
const label=x=>typeof x==='string'&&/^[a-zA-Z0-9_-]{1,80}$/.test(x);
const safe=x=>Number.isSafeInteger(x)&&x>=0;
const scope=k=>k?.owner==='336868992'&&typeof k.project==='string'&&/^eg-fenced-git-[a-z0-9-]{1,45}$/.test(k.project);
const repo='19wolfalone92/Execution-Guard',repoId=1471469300,ref='refs/heads/feature/administrative-gateway-agw1-20261202';
const prep=(db,sql,args=[])=>db.prepare(sql).bind(...args);
const select=(db,k,id)=>prep(db,'SELECT * FROM eg_git_intent WHERE owner=? AND project=? AND operation_id=?',[k.owner,k.project,id]).first();
const held="w.owner=? AND w.project=? AND w.executor=? AND w.task=? AND w.lease_id=? AND w.generation=? AND w.head=? AND w.revision=? AND w.revoked=0 AND w.expires>?";
const args=(k,now)=>[k.owner,k.project,k.executor,k.task,k.lease_id,k.generation,k.expected_head,k.expected_revision,now];
const holder=k=>scope(k)&&label(k.executor)&&label(k.task)&&label(k.lease_id)&&safe(k.generation)&&k.generation>0&&hex(k.expected_head)&&safe(k.expected_revision);
// Journal locks the project across lease expiry. No reacquire until
// authoritative reconciliation, not merely an old HEAD or timeout.
export const GIT_DDL=Object.freeze([
 "CREATE TABLE IF NOT EXISTS eg_git_intent(owner TEXT NOT NULL,project TEXT NOT NULL,operation_id TEXT NOT NULL,executor TEXT NOT NULL,task TEXT NOT NULL,lease_id TEXT NOT NULL,generation INTEGER NOT NULL,expected_head TEXT NOT NULL,expected_revision INTEGER NOT NULL,target_head TEXT NOT NULL,target_tree TEXT NOT NULL,repository_node TEXT NOT NULL,state TEXT NOT NULL,version INTEGER NOT NULL,receipt_json TEXT,receipt_sha256 TEXT,PRIMARY KEY(owner,project,operation_id))",
 "CREATE UNIQUE INDEX IF NOT EXISTS eg_git_one_pending ON eg_git_intent(owner,project) WHERE state NOT IN ('ABORTED_UNSENT','RECONCILED')",
 "CREATE TRIGGER IF NOT EXISTS eg_git_writer_hold BEFORE UPDATE ON eg_writer_lease WHEN NEW.generation<>OLD.generation OR NEW.event='commit' BEGIN SELECT CASE WHEN EXISTS(SELECT 1 FROM eg_git_intent j WHERE j.owner=OLD.owner AND j.project=OLD.project AND j.state NOT IN ('ABORTED_UNSENT','RECONCILED') AND NOT (j.state='APPLIED_OBSERVED' AND NEW.generation=OLD.generation AND NEW.event='commit' AND NEW.head=j.target_head AND NEW.revision=j.expected_revision+1 AND NEW.last_delivery=j.operation_id AND NEW.last_payload=j.receipt_json AND NEW.last_digest=j.receipt_sha256)) THEN RAISE(ABORT,'external_intent_unresolved') END; END",
 "CREATE TRIGGER IF NOT EXISTS eg_git_reconciled AFTER UPDATE ON eg_writer_lease WHEN NEW.event='commit' AND NEW.last_delivery IS NOT OLD.last_delivery BEGIN UPDATE eg_git_intent SET state='RECONCILED',version=version+1 WHERE owner=NEW.owner AND project=NEW.project AND operation_id=NEW.last_delivery AND state='APPLIED_OBSERVED' AND target_head=NEW.head AND receipt_sha256=NEW.last_digest; END"
 ]);
export async function initializeGitIntent(db){for(const sql of GIT_DDL)await prep(db,sql).run();}
export async function prepareGitIntent(db,k,op,policy,now){
 if(!holder(k)||!label(op)||!safe(now)||policy?.repo!==repo||policy.repository_id!==repoId||policy.ref!==ref||typeof policy.repository_node!=='string'||!/^[a-zA-Z0-9_=-]{1,128}$/.test(policy.repository_node)||!hex(policy.target_head)||!hex(policy.target_tree)||policy.target_head===k.expected_head||policy.expected_head!==k.expected_head||policy.approved!==true)return null;
 const r=await prep(db,"INSERT INTO eg_git_intent(owner,project,operation_id,executor,task,lease_id,generation,expected_head,expected_revision,target_head,target_tree,repository_node,state,version) SELECT w.owner,w.project,?,w.executor,w.task,w.lease_id,w.generation,w.head,w.revision,?,?,?,'PREPARED',1 FROM eg_writer_lease w WHERE "+held+" ON CONFLICT DO NOTHING RETURNING *",[op,policy.target_head,policy.target_tree,policy.repository_node,...args(k,now)]).first();
 if(r)return r;
 // A duplicate read is not permission to send; conflicting payload denied.
 const p=await select(db,k,op);
 return p&&p.executor===k.executor&&p.task===k.task&&p.lease_id===k.lease_id&&p.generation===k.generation&&p.expected_head===k.expected_head&&p.expected_revision===k.expected_revision&&p.target_head===policy.target_head&&p.target_tree===policy.target_tree&&p.repository_node===policy.repository_node?p:null;
}
export async function abortUnsentGitIntent(db,k,op,now){
 if(!holder(k)||!label(op)||!safe(now))return null;
 return prep(db,"UPDATE eg_git_intent SET state='ABORTED_UNSENT',version=version+1 WHERE owner=? AND project=? AND operation_id=? AND state='PREPARED' AND generation=? AND EXISTS(SELECT 1 FROM eg_writer_lease w WHERE "+held+") RETURNING *",[k.owner,k.project,op,k.generation,...args(k,now)]).first();
}
// Trusted maintenance only. Atomic race against the one-use send claim.
// Expiry is NOT evidence that a claimed operation did not execute.
export async function abortExpiredUnsent(db,k,op,now){
 if(!scope(k)||!label(op)||!safe(now))return null;
 return prep(db,"UPDATE eg_git_intent SET state='ABORTED_UNSENT',version=version+1 WHERE owner=? AND project=? AND operation_id=? AND state='PREPARED' AND NOT EXISTS(SELECT 1 FROM eg_writer_lease w WHERE w.owner=eg_git_intent.owner AND w.project=eg_git_intent.project AND w.generation=eg_git_intent.generation AND w.revoked=0 AND w.expires>?) RETURNING *",[k.owner,k.project,op,now]).first();
}
export function gitMutation(j){
 if(!j||!scope(j)||j.state!=='SEND_UNCERTAIN'||!hex(j.expected_head)||!hex(j.target_head)||j.expected_head===j.target_head||!label(j.operation_id)||typeof j.repository_node!=='string')throw Error('invalid_intent');
 return {query:'mutation EgRef($input:UpdateRefsInput!){updateRefs(input:$input){clientMutationId}}',variables:{input:{repositoryId:j.repository_node,clientMutationId:j.operation_id,refUpdates:[{name:ref,beforeOid:j.expected_head,afterOid:j.target_head,force:false}]}}};
}
const identity=(v,j)=>v?.repo===repo&&v.repository_id===repoId&&v.repository_node===j.repository_node&&v.ref===ref&&hex(v.head)&&hex(v.tree);
const target=(v,j)=>identity(v,j)&&v.head===j.target_head&&v.tree===j.target_tree&&Array.isArray(v.parents)&&v.parents.length===1&&v.parents[0]===j.expected_head;
// readRef and conditionalUpdate are trusted adapters (not public request args).
// No built-in network mutation; actual installation with Contents Write not authorized.
export async function executeGitIntent(db,k,op,{clock=Date.now,readRef,conditionalUpdate}={}){
 if(!holder(k)||!label(op)||typeof readRef!=='function'||typeof conditionalUpdate!=='function')return {status:'DENIED'};
 const j=await select(db,k,op);if(!j||j.state!=='PREPARED')return {status:'RECONCILE_REQUIRED'};
 let observed;try{observed=await readRef();}catch{return {status:'UNSENT_UPSTREAM_UNAVAILABLE'};}
 if(!identity(observed,j)||observed.head!==j.expected_head)return {status:'UNSENT_CONFLICT'};
 const now=clock();if(!safe(now))return {status:'DENIED'};
 const c=await prep(db,"UPDATE eg_git_intent SET state='SEND_UNCERTAIN',version=version+1 WHERE owner=? AND project=? AND operation_id=? AND state='PREPARED' AND version=? AND executor=? AND task=? AND lease_id=? AND generation=? AND expected_head=? AND expected_revision=? AND EXISTS(SELECT 1 FROM eg_writer_lease w WHERE "+held+") RETURNING *",[k.owner,k.project,op,j.version,k.executor,k.task,k.lease_id,k.generation,k.expected_head,k.expected_revision,...args(k,now)]).first();
 if(!c)return {status:'DENIED'};
 // If this await loses its response, never send a second time.
 try{await conditionalUpdate(gitMutation(c));}catch{/* ambiguous even on transport error */}
 return {status:'RECONCILE_REQUIRED'};
}
export async function reconcileGitIntent(db,k,op,readRef){
 if(!scope(k)||!label(op)||typeof readRef!=='function')return {status:'DENIED'};
 let j=await select(db,k,op);if(!j)return {status:'NOT_FOUND'};
 if(j.state==='RECONCILED')return {status:'RECONCILED',sha256:j.receipt_sha256};
 if(j.state!=='SEND_UNCERTAIN'&&j.state!=='APPLIED_OBSERVED')return {status:j.state};
 let observed;try{observed=await readRef();}catch{return {status:'RECONCILE_REQUIRED'};}
 if(!target(observed,j))return {status:identity(observed,j)&&observed.head===j.expected_head?'UNKNOWN_OLD_HEAD':'QUARANTINED_CONFLICT'};
 const payload=JSON.stringify({operation_id:op,repo,repository_id:repoId,ref,before:j.expected_head,after:j.target_head,tree:j.target_tree,scope:'independent_ref_observation_not_actor_attribution'});
 const digest=hash(payload);
 if(j.state==='SEND_UNCERTAIN'){
  j=await prep(db,"UPDATE eg_git_intent SET state='APPLIED_OBSERVED',version=version+1,receipt_json=?,receipt_sha256=? WHERE owner=? AND project=? AND operation_id=? AND state='SEND_UNCERTAIN' AND version=? RETURNING *",[payload,digest,k.owner,k.project,op,j.version]).first()??await select(db,k,op);
 }
 if(j.state==='RECONCILED')return {status:'RECONCILED',sha256:j.receipt_sha256};
 if(j.state!=='APPLIED_OBSERVED'||j.receipt_json!==payload||j.receipt_sha256!==digest)return {status:'RECONCILE_REQUIRED'};
 // Trusted reconciliation, NOT an expired client's authorization. D1 witness,
 // projected checkpoint, receipt, audit and journal transition are atomic.
 await prep(db,"UPDATE eg_writer_lease SET head=?,revision=revision+1,revoked=1,expires=0,event='commit',last_delivery=?,last_payload=?,last_digest=? WHERE owner=? AND project=? AND head=? AND revision=? AND generation=? AND EXISTS(SELECT 1 FROM eg_git_intent j WHERE j.owner=eg_writer_lease.owner AND j.project=eg_writer_lease.project AND j.operation_id=? AND j.state='APPLIED_OBSERVED' AND j.receipt_sha256=?)",[j.target_head,op,payload,digest,k.owner,k.project,j.expected_head,j.expected_revision,j.generation,op,digest]).run();
 const back=await select(db,k,op);return back?.state==='RECONCILED'?{status:'RECONCILED',sha256:digest}:{status:'RECONCILE_REQUIRED'};
}
