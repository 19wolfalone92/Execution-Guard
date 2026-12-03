// AGW8 candidate: internal D1 ledger only. Do not expose through MCP or invoke
// from the legacy retry scheduler until machine authorization and hosted qualification.
import { createHash } from 'node:crypto';
const sha = x => createHash('sha256').update(x).digest('hex');
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const hex40 = /^[0-9a-f]{40}$/;
const hex64 = /^[0-9a-f]{64}$/;
const projectId = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const natural = x => Number.isSafeInteger(x) && x >= 0;
const positive = x => natural(x) && x > 0;
const exact = (x, keys) => x && typeof x === 'object' && !Array.isArray(x) && Object.keys(x).length === keys.length && keys.every(k=>Object.hasOwn(x,k));
const terminal = ['SUCCEEDED','FAILED','CANCELLED'];
export const RESOURCES = Object.freeze(['wall_ms','cpu_ms','memory_mib','disk_mib','processes','slots','result_bytes','artifact_bytes','github_requests','d1_reads','d1_writes','kv_operations','cron_invocations','cost_microusd']);
const active = ['memory_mib','disk_mib','processes','slots'];
const DAY_MS=86400000;
export function cloudDayStart(now){if(!natural(now)||Math.floor(now/DAY_MS)*DAY_MS>Number.MAX_SAFE_INTEGER-DAY_MS)throw Error('invalid_clock');return Math.floor(now/DAY_MS)*DAY_MS;}
const dailyScope=(scope,start)=>'daily:'+start+':'+scope;
const dailyBindings=(scope,now)=>{const start=cloudDayStart(now);return [start,scope,dailyScope('system',start),dailyScope(scope,start)];};
export const cloudDailyBindings=dailyBindings;
const validScope=scope=>scope==='system'||(typeof scope==='string'&&scope.split('/').length===2&&scope.split('/').every(s=>projectId.test(s)));
const vector = x => exact(x,RESOURCES) && RESOURCES.every(k=>natural(x[k]) && x[k]<=1e12);
const canonical = x => JSON.stringify(Object.fromEntries(Object.keys(x).sort().map(k=>[k,x[k]])));
const permitKeys = ['owner','project','logical_id','attempt_id','generation','authorization_revision','repository_id','workflow_id','ref','head','tree','operation','operation_fingerprint','deadline_ms','budget_revision','resources'];
// Only fixed bounded qualification. No commands, paths, shell or user-provided executable code.
const OP = 'fixed-arithmetic-v1';
const FINGERPRINT = sha(JSON.stringify({operation:OP,input:[6,7]}));
export const fixedOperationFingerprint = FINGERPRINT;
const validPermit = p => exact(p,permitKeys) && ['owner','project','logical_id','attempt_id','head','tree'].every(k=>typeof p[k]==='string') && projectId.test(p.owner) && projectId.test(p.project) && uuid.test(p.logical_id) && uuid.test(p.attempt_id) && positive(p.generation) && positive(p.authorization_revision) && positive(p.repository_id) && positive(p.workflow_id) && typeof p.ref==='string' && /^[A-Za-z0-9][A-Za-z0-9_./-]{0,199}$/.test(p.ref) && !p.ref.includes('..') && !p.ref.includes('//') && hex40.test(p.head) && hex40.test(p.tree) && p.operation===OP && p.operation_fingerprint===FINGERPRINT && positive(p.deadline_ms) && positive(p.budget_revision) && vector(p.resources) && p.resources.slots===1 && p.resources.wall_ms>0 && p.resources.cpu_ms>0 && p.resources.memory_mib>0 && p.resources.disk_mib>0 && p.resources.processes>0 && p.resources.result_bytes>=2 && p.resources.github_requests>0 && p.resources.d1_reads>0 && p.resources.d1_writes>0 && p.resources.artifact_bytes===0 && p.resources.cost_microusd===0;
const schema = [
`CREATE TABLE IF NOT EXISTS eg_cloud_budget (scope TEXT PRIMARY KEY,revision INTEGER NOT NULL,valid_until INTEGER NOT NULL,limits_json TEXT NOT NULL CHECK(json_valid(limits_json)))`,
`CREATE TABLE IF NOT EXISTS eg_cloud_authorization (owner TEXT NOT NULL,project TEXT NOT NULL,logical_id TEXT NOT NULL,generation INTEGER NOT NULL,attempt_id TEXT NOT NULL UNIQUE,fence TEXT NOT NULL UNIQUE,revision INTEGER NOT NULL,deadline INTEGER NOT NULL,revoked INTEGER NOT NULL DEFAULT 0 CHECK(revoked IN (0,1)),PRIMARY KEY(owner,project,logical_id,generation))`,
`CREATE TABLE IF NOT EXISTS eg_cloud_attempt (attempt_id TEXT PRIMARY KEY,owner TEXT NOT NULL,project TEXT NOT NULL,logical_id TEXT NOT NULL,generation INTEGER NOT NULL,authorization_revision INTEGER NOT NULL,fence TEXT NOT NULL UNIQUE,permit_json TEXT NOT NULL,resources_json TEXT NOT NULL,deadline INTEGER NOT NULL,state TEXT NOT NULL,version INTEGER NOT NULL,run_id INTEGER UNIQUE,run_attempt INTEGER,observed_conclusion TEXT,dispatch_http_status INTEGER,dispatch_run_hint INTEGER,delivery_state TEXT NOT NULL DEFAULT 'NOT_CLAIMED',consumed INTEGER NOT NULL DEFAULT 0,slot_released INTEGER NOT NULL DEFAULT 0,cancel_requested INTEGER NOT NULL DEFAULT 0,execution_claimed INTEGER NOT NULL DEFAULT 0,quarantined INTEGER NOT NULL DEFAULT 0,receipt_json TEXT,receipt_sha256 TEXT,terminal_scope TEXT,UNIQUE(owner,project,logical_id,generation),CHECK(consumed IN (0,1)),CHECK(slot_released IN (0,1)),CHECK(cancel_requested IN (0,1)),CHECK(execution_claimed IN (0,1)),CHECK(quarantined IN (0,1)))`,
// The existing UNIQUE(owner,project,logical_id,generation) autoindex is sufficient.
// Do not drop a legacy index during initialization or change existing storage.
];
const prep = (db,sql,args=[])=>db.prepare(sql).bind(...args);
export async function initializeCloudLedger(db){for(const sql of schema) await prep(db,sql).run();}
// Trusted operator configuration only; never inferred from eg:write or a client request.
// A revision may tighten or extend a limit only after external billing reconciliation.
export async function configureCloudBudget(db,scope,revision,validUntil,limits){
 if(!(scope==='system'||/^[a-z0-9][a-z0-9_-]{0,63}\/[a-z0-9][a-z0-9_-]{0,63}$/.test(scope))||!positive(revision)||!positive(validUntil)||!vector(limits)||limits.cost_microusd!==0) throw Error('invalid_budget');
 return !!await prep(db,`INSERT INTO eg_cloud_budget VALUES(?,?,?,?) ON CONFLICT(scope) DO UPDATE SET revision=excluded.revision,valid_until=excluded.valid_until,limits_json=excluded.limits_json WHERE excluded.revision>eg_cloud_budget.revision RETURNING revision`,[scope,revision,validUntil,canonical(limits)]).first();
}
// A daily row is additional to the original cumulative policy. Only a trusted
// operator may configure it after checking the actual remaining account budget.
export async function configureCloudDailyBudget(db,scope,revision,start,validUntil,limits){
 if(!validScope(scope)||!positive(revision)||!natural(start)||cloudDayStart(start)!==start||!positive(validUntil)||validUntil<=start||validUntil>start+DAY_MS||!vector(limits)||limits.cost_microusd!==0||limits.d1_writes>100000||limits.d1_reads>5000000)throw Error('invalid_daily_budget');
 return !!await prep(db,`INSERT INTO eg_cloud_budget VALUES(?,?,?,?) ON CONFLICT(scope) DO UPDATE SET revision=excluded.revision, valid_until=excluded.valid_until, limits_json=excluded.limits_json WHERE excluded.revision>eg_cloud_budget.revision RETURNING revision`,[dailyScope(scope,start),revision,validUntil,canonical(limits)]).first();
}
const serializePermit=p=>canonical({...p,resources:JSON.parse(canonical(p.resources))});
// INTERNAL trusted grant provisioning. Caller must verify actual owner, operation,
// repository allowlist, current Git HEAD/tree and separate machine authorization.
// No grant provisioning is exposed to MCP; no current machine credential exists.
export async function registerCloudAuthorization(db,p,now){
 if(!validPermit(p)||!natural(now)||p.deadline_ms<=now)throw Error('invalid_authorization');
 const fence=sha(serializePermit(p));
 const row=await prep(db,`INSERT INTO eg_cloud_authorization(owner,project,logical_id,generation,attempt_id,fence,revision,deadline) VALUES(?,?,?,?,?,?,?,?) ON CONFLICT DO NOTHING RETURNING fence`,[p.owner,p.project,p.logical_id,p.generation,p.attempt_id,fence,p.authorization_revision,p.deadline_ms]).first();
 return !!row;
}
export async function revokeCloudAuthorization(db,p){
 if(!validPermit(p))return false;
 return !!await prep(db,`UPDATE eg_cloud_authorization SET revoked=1 WHERE owner=? AND project=? AND logical_id=? AND generation=? AND attempt_id=? AND fence=? AND revision=? AND revoked=0 RETURNING fence`,[p.owner,p.project,p.logical_id,p.generation,p.attempt_id,sha(serializePermit(p)),p.authorization_revision]).first();
}
const view = row=>{
 if(!row)return null;
 const resources=JSON.parse(row.resources_json),daily_start=resources._eg_daily_start??null;
 delete resources._eg_daily_start;
 return {...row,permit:JSON.parse(row.permit_json),resources,daily_start};
};
export async function readCloudAttempt(db,owner,project,id){return view(await prep(db,'SELECT * FROM eg_cloud_attempt WHERE owner=? AND project=? AND attempt_id=?',[owner,project,id]).first());}
// One materialized aggregation, not a rescan of the entire ledger per resource
// and scope. Active capacity is held across dates; consumptive daily maxima
// are charged for the attempt's deadline UTC day. Original cumulative ceilings
// remain in force. Legacy attempts are included conservatively, never rearmed.
const aggregate=(project,daily,alias)=>'json_object('+RESOURCES.map(k=>{
 const cond=[project?'a.owner=q.owner AND a.project=q.project':'1',
  active.includes(k)?'a.slot_released=0':daily?'a.deadline>=q.day_start AND a.deadline<q.day_end':'1'].join(' AND ');
 return "'"+k+"',COALESCE(SUM(CASE WHEN "+cond+" THEN json_extract(a.resources_json,'$."+k+"') ELSE 0 END),0)";
}).join(',')+') AS '+alias;
const totalExpressions=[aggregate(false,false,'system_all'),aggregate(true,false,'project_all'),aggregate(false,true,'system_day'),aggregate(true,true,'project_day')].join(',');
const totalForScope="CASE WHEN b.scope='system' THEN t.system_all WHEN b.scope=q.project_scope THEN t.project_all WHEN b.scope=q.day_system THEN t.system_day ELSE t.project_day END";
// Admission and intent are a single SQLite statement/transaction. PREPARED,
// AUTHORIZED and BUDGET_RESERVED are preconditions, not separately visible states.
// Upstream must independently validate identity, authorization, HEAD/tree, and billing.
export async function commitCloudIntent(db,p,now){
 if(!validPermit(p)||!natural(now))throw Error('invalid_or_expired_permit');
 const permit=serializePermit(p);
 const fence=sha(permit);
 const previous=await readCloudAttempt(db,p.owner,p.project,p.attempt_id);
 if(previous)return previous.fence===fence?{outcome:'DEDUPLICATED',attempt:previous}:{outcome:'DENIED'};
 const start=cloudDayStart(now);
 if(p.deadline_ms<=now||p.deadline_ms>=start+DAY_MS)throw Error('invalid_or_expired_permit');
 const scope=p.owner+'/'+p.project;
 const sql=`WITH q(owner,project,day_start,day_end,project_scope,day_system,day_project) AS (VALUES(?,?,?,?,?,?,?)),
 totals AS MATERIALIZED(SELECT ${totalExpressions} FROM eg_cloud_attempt a CROSS JOIN q)
 INSERT INTO eg_cloud_attempt(attempt_id,owner,project,logical_id,generation,authorization_revision,fence,permit_json,resources_json,deadline,state,version)
 SELECT ?,?,?,?,?,?,?,?,?,?,'DISPATCH_INTENT_COMMITTED',1
 WHERE EXISTS(SELECT 1 FROM eg_cloud_authorization g WHERE g.attempt_id=? AND g.owner=? AND g.project=? AND g.logical_id=? AND g.generation=? AND g.revision=? AND g.fence=? AND g.deadline=? AND g.revoked=0)
 AND (SELECT COUNT(*) FROM eg_cloud_budget b CROSS JOIN q WHERE b.scope IN ('system',q.project_scope,q.day_system,q.day_project) AND b.revision=? AND b.valid_until>=?)=4
 AND NOT EXISTS(SELECT 1 FROM eg_cloud_attempt a WHERE a.owner=? AND a.project=? AND a.logical_id=? AND (a.generation>=? OR a.slot_released=0 OR a.authorization_revision>=?))
 AND ?=1+COALESCE((SELECT MAX(generation) FROM eg_cloud_attempt WHERE owner=? AND project=? AND logical_id=?),0)
 AND NOT EXISTS(SELECT 1 FROM eg_cloud_budget b CROSS JOIN json_each(?) req CROSS JOIN totals t CROSS JOIN q
 WHERE b.scope IN ('system',q.project_scope,q.day_system,q.day_project) AND (json_type(b.limits_json,'$.'||req.key) IS NOT 'integer' OR req.value+json_extract(${totalForScope},'$.'||req.key)>json_extract(b.limits_json,'$.'||req.key)))
 ON CONFLICT DO NOTHING RETURNING *`;
 const args=[p.owner,p.project,start,start+DAY_MS,scope,dailyScope('system',start),dailyScope(scope,start),p.attempt_id,p.owner,p.project,p.logical_id,p.generation,p.authorization_revision,fence,permit,canonical({...p.resources,_eg_daily_start:start}),p.deadline_ms,p.attempt_id,p.owner,p.project,p.logical_id,p.generation,p.authorization_revision,fence,p.deadline_ms,p.budget_revision,p.deadline_ms,p.owner,p.project,p.logical_id,p.generation,p.authorization_revision,p.generation,p.owner,p.project,p.logical_id,canonical(p.resources)];
 const row=await prep(db,sql,args).first(); if(row)return {outcome:'COMMITTED',attempt:view(row)};
 const existing=await readCloudAttempt(db,p.owner,p.project,p.attempt_id);
 if(existing?.fence===fence)return {outcome:'DEDUPLICATED',attempt:existing};
 return {outcome:'DENIED'};
}
// Only the caller receiving this successful CAS may send one POST. A lost CAS
// response is NOT permission to send; neither a readback nor lease grants a retry.
export async function claimDispatchOnce(db,a,now){
 if(!a||!natural(now))return null;
 return view(await prep(db,`UPDATE eg_cloud_attempt SET state='DISPATCH_UNCERTAIN',delivery_state='UNKNOWN',consumed=1,version=version+1 WHERE attempt_id=? AND owner=? AND project=? AND fence=? AND version=? AND state='DISPATCH_INTENT_COMMITTED' AND consumed=0 AND deadline>? AND EXISTS(SELECT 1 FROM eg_cloud_authorization g WHERE g.attempt_id=eg_cloud_attempt.attempt_id AND g.fence=eg_cloud_attempt.fence AND g.revoked=0 AND g.deadline=eg_cloud_attempt.deadline) AND json_type(eg_cloud_attempt.resources_json,'$._eg_daily_start')='integer' AND json_extract(eg_cloud_attempt.resources_json,'$._eg_daily_start')=? AND (SELECT COUNT(*) FROM eg_cloud_budget WHERE scope IN ('system',?,?,?) AND revision=json_extract(eg_cloud_attempt.permit_json,'$.budget_revision') AND valid_until>=eg_cloud_attempt.deadline)=4 RETURNING *`,[a.attempt_id,a.owner,a.project,a.fence,a.version,now,...dailyBindings(a.owner+'/'+a.project,now)]).first());
}
// Reconciliation is for an INTERNAL verifier's authoritative, fully paginated
// GitHub observation (not arbitrary MCP inputs). This module does not perform GET.
// Negative observations never re-arm dispatch, even if the request was not sent.
export const correlationTitle = a=>'eg:'+a.attempt_id+':'+a.fence;
const runKeys=['id','run_attempt','repository_id','workflow_id','event','head_branch','head_sha','tree','display_title','operation_fingerprint','status','conclusion'];
function matchRun(a,r){const p=a.permit;return exact(r,runKeys)&&positive(r.id)&&r.run_attempt===1&&r.repository_id===p.repository_id&&r.workflow_id===p.workflow_id&&r.event==='workflow_dispatch'&&r.head_branch===p.ref&&r.head_sha===p.head&&r.tree===p.tree&&r.display_title===correlationTitle(a)&&r.operation_fingerprint===p.operation_fingerprint&&['queued','in_progress','completed'].includes(r.status)&&(r.status==='completed'?['success','failure','cancelled'].includes(r.conclusion):r.conclusion===null);}
async function cas(db,a,states,next,extra='',values=[]){
 return view(await prep(db,`UPDATE eg_cloud_attempt SET state=?,version=version+1${extra} WHERE attempt_id=? AND owner=? AND project=? AND fence=? AND version=? AND state IN (${states.map(()=>'?').join(',')}) RETURNING *`,[next,...values,a.attempt_id,a.owner,a.project,a.fence,a.version,...states]).first());
}
async function authoritative(db,a){if(!a)return null;const stored=await readCloudAttempt(db,a.owner,a.project,a.attempt_id);return stored&&stored.fence===a.fence&&stored.version===a.version?stored:null;}
// Accept only a direct response from the trusted sender, never a user claim.
// Even a rejection retains the reservation. HTTP 200 is a run hint, not proof.
export async function recordDispatchResponse(db,a,{http_status,workflow_run_id}={}){
 a=await authoritative(db,a);if(!a||a.state!=='DISPATCH_UNCERTAIN'||a.consumed!==1||a.dispatch_http_status!==null||!positive(http_status)||http_status>599)return null;
 const accepted=http_status===200&&positive(workflow_run_id);
 const rejected=[400,401,403,404,422].includes(http_status)&&workflow_run_id===undefined;
 return cas(db,a,['DISPATCH_UNCERTAIN'],accepted?'DISPATCHED':rejected?'RECOVERY_PENDING':'DISPATCH_UNCERTAIN',',dispatch_http_status=?,dispatch_run_hint=?,delivery_state=?',[http_status,accepted?workflow_run_id:null,accepted?'ACCEPTED':rejected?'REJECTED':'UNKNOWN']);
}
const unsettled=['DISPATCH_UNCERTAIN','RECOVERY_PENDING','DISPATCHED','RUNNING','CANCEL_REQUESTED','TERMINATION_PENDING'];
// An identical observation is a read, not a new grant. The authoritative read
// above each reconciliation is the linearization point; any later mutation
// still requires its version/fence CAS. Never re-arm a consumed dispatch.
function reconcileRecovery(db,a,quarantine=false){
 if(a.state==='RECOVERY_PENDING'&&(!quarantine||a.quarantined===1))return a;
 return cas(db,a,[a.state],'RECOVERY_PENDING',quarantine?',quarantined=1':'');
}
export async function reconcileCloudRun(db,a,runs,{complete=false}={}){
 a=await authoritative(db,a);
 if(!a||a.consumed!==1||!unsettled.includes(a.state)||!Array.isArray(runs)||runs.length>1000)return null;
 const correlated=runs.filter(r=>r?.display_title===correlationTitle(a)||r?.id===a.run_id);
 const ids=new Set(correlated.map(r=>r.id));
 // A previously observed contradictory run identity is a sticky incident. A
 // later single result cannot prove what happened to the conflicting run.
 const conflict=ids.size>1||correlated.some(r=>!matchRun(a,r)||(a.run_id&&a.run_id!==r.id)||(a.dispatch_run_hint&&a.dispatch_run_hint!==r.id));
 if(a.quarantined||conflict||correlated.some(r=>a.observed_conclusion!==null&&(r.status!=='completed'||r.conclusion!==a.observed_conclusion)))return reconcileRecovery(db,a,true);
 const good=complete&&ids.size===1&&correlated.length===1;
 if(!good)return reconcileRecovery(db,a);
 const r=correlated[0];
 let next=r.status==='completed'?'TERMINATION_PENDING':r.status==='in_progress'?'RUNNING':'DISPATCHED';
 if(a.cancel_requested||a.state==='TERMINATION_PENDING')next='TERMINATION_PENDING';
 else if(a.state==='RUNNING'&&next==='DISPATCHED')return reconcileRecovery(db,a);
 if(a.state===next&&a.run_id===r.id&&a.run_attempt===1&&a.observed_conclusion===r.conclusion&&a.delivery_state==='OBSERVED')return a;
 try{return await cas(db,a,[a.state],next,',run_id=?,run_attempt=1,observed_conclusion=?,delivery_state=\'OBSERVED\'',[r.id,r.conclusion]);}catch(e){if(/UNIQUE/i.test(String(e)))return reconcileRecovery(db,a,true);throw e;}
}
// Separate one-use EXECUTION grant. The authenticated runner-side callback
// must independently prove its run identity and use this CAS before computing.
// The current candidate does not expose that callback or trust a client claim.
export async function claimCloudExecutionOnce(db,a,run,now){
 a=await authoritative(db,a);
 if(!a||!natural(now)||!matchRun(a,run)||run.status!=='in_progress'||run.id!==a.run_id||a.execution_claimed!==0||a.quarantined!==0||a.cancel_requested!==0||a.deadline<=now)return null;
 return view(await prep(db,`UPDATE eg_cloud_attempt SET state='RUNNING',execution_claimed=1,version=version+1 WHERE attempt_id=? AND owner=? AND project=? AND fence=? AND version=? AND run_id=? AND run_attempt=1 AND state IN ('DISPATCHED','RUNNING') AND consumed=1 AND execution_claimed=0 AND quarantined=0 AND cancel_requested=0 AND deadline>? AND EXISTS(SELECT 1 FROM eg_cloud_authorization g WHERE g.attempt_id=eg_cloud_attempt.attempt_id AND g.fence=eg_cloud_attempt.fence AND g.revoked=0 AND g.deadline=eg_cloud_attempt.deadline) AND json_type(eg_cloud_attempt.resources_json,'$._eg_daily_start')='integer' AND json_extract(eg_cloud_attempt.resources_json,'$._eg_daily_start')=? AND (SELECT COUNT(*) FROM eg_cloud_budget WHERE scope IN ('system',?,?,?) AND revision=json_extract(eg_cloud_attempt.permit_json,'$.budget_revision') AND valid_until>=eg_cloud_attempt.deadline)=4 RETURNING *`,[a.attempt_id,a.owner,a.project,a.fence,a.version,run.id,now,...dailyBindings(a.owner+'/'+a.project,now)]).first());
}
// Cancellation is an intent, not confirmation; no GitHub cancellation request here.
export async function requestCloudCancellation(db,a){if(!a)return null;return cas(db,a,['DISPATCH_INTENT_COMMITTED','DISPATCHED','RUNNING','RECOVERY_PENDING','DISPATCH_UNCERTAIN'],'CANCEL_REQUESTED',',cancel_requested=1');}
// Atomic proof of not-sent is available ONLY when no dispatch claim was ever
// consumed. No external process is alleged terminated. Do not refund spent quotas.
export async function finalizeUnclaimedCancellation(db,a){
 a=await authoritative(db,a);if(!a||a.state!=='CANCEL_REQUESTED'||a.consumed!==0||a.run_id!==null||a.dispatch_run_hint!==null)return null;
 const receipt=canonical({attempt_id:a.attempt_id,generation:a.generation,fence:a.fence,conclusion:'cancelled',scope:'ledger_unclaimed_no_send'});
 return cas(db,a,['CANCEL_REQUESTED'],'CANCELLED',',receipt_json=?,receipt_sha256=?,terminal_scope=?,slot_released=1',[receipt,sha(receipt),'ledger_unclaimed_no_send']);
}
// Independent verifier must supply the actual platform terminal observation.
// Neither platform status nor hash is physical process termination evidence.
const proofKeys=['run','conclusion','platform_terminal','physical_termination','verification_scope','output_sha256','evidence_sha256'];
export async function confirmCloudTermination(db,a,proof){
 a=await authoritative(db,a);
 if(!a||a.quarantined!==0||!exact(proof,proofKeys)||!matchRun(a,proof.run)||proof.run.id!==a.run_id||proof.run.status!=='completed'||proof.platform_terminal!==true||proof.run.conclusion!==proof.conclusion||a.observed_conclusion!==proof.conclusion||!['success','failure','cancelled'].includes(proof.conclusion)||typeof proof.evidence_sha256!=='string'||typeof proof.output_sha256!=='string'||!hex64.test(proof.evidence_sha256)||!hex64.test(proof.output_sha256)||typeof proof.physical_termination!=='boolean'||!['platform_terminal_only','independent_containment'].includes(proof.verification_scope)||proof.physical_termination!==(proof.verification_scope==='independent_containment')||(proof.conclusion==='success'&&(a.execution_claimed!==1||proof.output_sha256!==sha('42'))))return null;
 const receipt=canonical({...proof,run:JSON.parse(canonical(proof.run))});
 if(Buffer.byteLength(receipt)>4096)return null;
 // A platform-only receipt remains terminal-pending with reservation retained.
 if(!proof.physical_termination){
  const hash=sha(receipt);
  if(a.state==='TERMINATION_PENDING'&&a.receipt_json===receipt&&a.receipt_sha256===hash&&a.terminal_scope===proof.verification_scope)return a;
  return cas(db,a,['TERMINATION_PENDING'],'TERMINATION_PENDING',',receipt_json=?,receipt_sha256=?,terminal_scope=?',[receipt,hash,proof.verification_scope]);
 }
 return cas(db,a,['TERMINATION_PENDING'],'TERMINATION_CONFIRMED',',receipt_json=?,receipt_sha256=?,terminal_scope=?',[receipt,sha(receipt),proof.verification_scope]);
}
export async function beginCloudVerification(db,a){if(!a)return null;return cas(db,a,['TERMINATION_CONFIRMED'],'VERIFYING');}
export async function finishCloudVerification(db,a,expectedReceiptHash){
 a=await authoritative(db,a);
 if(!a||a.state!=='VERIFYING'||!hex64.test(expectedReceiptHash)||a.receipt_sha256!==expectedReceiptHash||sha(a.receipt_json)!==expectedReceiptHash||a.terminal_scope!=='independent_containment')return null;
 const p=JSON.parse(a.receipt_json);const next={success:'SUCCEEDED',failure:'FAILED',cancelled:'CANCELLED'}[p.conclusion];if(!terminal.includes(next))return null;
 // Keep consumptive maxima charged. Only concurrent capacity is released.
 return cas(db,a,['VERIFYING'],next,',slot_released=1');
}
