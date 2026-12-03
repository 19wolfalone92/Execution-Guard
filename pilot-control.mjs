// AGW14 one fixed pre-authorized pilot. No generic commands; no automatic
// schema changes, grant creation, credential minting outside dispatch, or
// production scheduler activation. Existing preview has no platform Cron.
import * as L from './cloud-dispatch-ledger.mjs';
import {dispatchPilotOnce,observePilotRun,validPilotControlPermit} from './cloud-machine-pilot.mjs';
import {previewStorageReady} from './security.mjs';
import {fencedCall} from './fenced-checkpoint.mjs';
const owner='336868992',project='execution-guard-admin-gateway';
const prep=(db,sql,args=[])=>db.prepare(sql).bind(...args);
export async function initializePilotControl(db){
 await prep(db,"CREATE TABLE IF NOT EXISTS eg_pilot_tick(attempt_id TEXT PRIMARY KEY, ticks INTEGER NOT NULL DEFAULT 0,next_poll INTEGER NOT NULL DEFAULT 0)").run();
}
export async function pilotControlConfig(env){
 if(env?.EG_ENVIRONMENT!=='preview'||env.EG_AGW14_CONTROL_ENABLED!=='true'||env.EG_AGW9_ADMISSION_ENABLED!=='true'||env.EG_OWNER_GITHUB_ID!==owner||!await previewStorageReady(env))return null;
 try{
  if(typeof env.EG_AGW14_PERMIT_JSON!=='string'||env.EG_AGW14_PERMIT_JSON.length>4096||typeof env.EG_AGW9_POLICY_JSON!=='string'||env.EG_AGW9_POLICY_JSON.length>2048)return null;
  const permit=JSON.parse(env.EG_AGW14_PERMIT_JSON),policy=JSON.parse(env.EG_AGW9_POLICY_JSON);
  if(permit.owner!==owner||permit.project!==project||permit.head!==env.EG_RELEASE_SHA||!validPilotControlPermit(permit,policy))return null;
  const app={app_id:Number(env.EG_AGW14_APP_ID),installation_id:Number(env.EG_AGW14_INSTALLATION_ID),private_key_pem:env.EG_AGW14_APP_PRIVATE_KEY};
  if(typeof env.DB?.withSession!=='function')return null;
  return {db:env.DB.withSession('first-primary'),permit,policy,app};
 }catch{return null;}
}
const view=a=>a?{status:a.state,attempt_id:a.attempt_id,generation:a.generation,version:a.version,run_id:a.run_id,consumed:!!a.consumed,execution_claimed:!!a.execution_claimed,slot_released:!!a.slot_released,receipt_sha256:a.receipt_sha256}: {status:'NOT_SUBMITTED'};
const read=c=>L.readCloudAttempt(c.db,owner,project,c.permit.attempt_id);
export async function pilotSubmit(c,now=Date.now()){
 // The separate trusted operator must pre-register the exact authorization,
 // cumulative + daily budgets and permit. OAuth alone cannot create a grant.
 if(!validPilotControlPermit(c.permit,c.policy,now))return {status:'DENIED'};
 const r=await L.commitCloudIntent(c.db,c.permit,now);
 return {outcome:r.outcome,...view(r.attempt)};
}
const resultProject=a=>'eg-fenced-pilot-'+a.attempt_id;
async function deliver(c,a,now){
 if(!a?.slot_released||!['SUCCEEDED','FAILED','CANCELLED'].includes(a.state)||!a.receipt_sha256)return view(a);
 const project=resultProject(a);
 const value=JSON.stringify({attempt_id:a.attempt_id,head:a.permit.head,run_id:a.run_id,state:a.state,receipt_sha256:a.receipt_sha256,terminal_scope:a.terminal_scope});
 const saved=await prep(c.db,'SELECT revision,value FROM eg_checkpoints WHERE owner=? AND project=?',[owner,project]).first();
 if(saved)return {...view(a),delivery:saved.revision===1&&saved.value===value?'DELIVERED':'RECONCILE_REQUIRED',checkpoint:project};
 const holder={project,executor:'pilot-scheduler',task:a.attempt_id,expected_head:a.permit.head,expected_revision:0};
 const lease=await fencedCall(c.db,owner,'fenced_acquire',holder,a.permit.head,now);
 if(lease.status!=='ACQUIRED')return {...view(a),delivery:'PENDING'};
 const r=await fencedCall(c.db,owner,'fenced_commit',{...holder,lease_id:lease.lease_id,generation:lease.lease.generation,fencing_token:lease.lease.fencing_token,operation_id:a.attempt_id,value},a.permit.head,now);
 return {...view(a),delivery:['COMMITTED','DEDUPLICATED'].includes(r.status)?'DELIVERED':'PENDING',checkpoint:project};
}
export async function pilotStatus(c){const a=await read(c);if(!a?.slot_released)return view(a);const r=await prep(c.db,'SELECT revision,value FROM eg_checkpoints WHERE owner=? AND project=?',[owner,resultProject(a)]).first();return {...view(a),delivery:r?.revision===1?'CHECKPOINT_PRESENT':'PENDING'};}
export async function pilotCancel(c){
 let a=await read(c);if(!a)return view(a);
 if(!['CANCELLED','SUCCEEDED','FAILED','CANCEL_REQUESTED','TERMINATION_PENDING','TERMINATION_CONFIRMED','VERIFYING'].includes(a.state))a=await L.requestCloudCancellation(c.db,a)??await read(c);
 if(a.state==='CANCEL_REQUESTED'&&a.consumed===0)a=await L.finalizeUnclaimedCancellation(c.db,a)??await read(c);
 return view(a);
}
export async function pilotTick(c,{clock=Date.now,fetcher,verifier}={}){
 let a=await read(c);if(!a)return view(a);
 // Finalization of a proven unclaimed cancellation is a protective operation,
 // independent of the ordinary poll budget. No assumed physical termination.
 if(a.state==='CANCEL_REQUESTED'&&!a.consumed){await pilotCancel(c);return deliver(c,await read(c),clock());}
 if(a.slot_released)return deliver(c,a,clock());
 if(a.quarantined)return view(a);
 if(a.state==='TERMINATION_CONFIRMED'||a.state==='VERIFYING'){
  if(a.state==='TERMINATION_CONFIRMED')a=await L.beginCloudVerification(c.db,a)??await read(c);
  if(a.state==='VERIFYING')a=await L.finishCloudVerification(c.db,a,a.receipt_sha256)??await read(c);
  return a.slot_released?deliver(c,a,clock()):view(a);
 }
 const now=clock();
 if(!a.consumed&&!validPilotControlPermit(c.permit,c.policy,now))return {status:'DENIED'};
 // Bounded durable claim before any network call. Lost response consumes the
 // poll; no retry of dispatch. Max four ticks, no more than one per 15 sec.
 const claim=await prep(c.db,"INSERT INTO eg_pilot_tick(attempt_id,ticks,next_poll) VALUES(?,1,?) ON CONFLICT(attempt_id) DO UPDATE SET ticks=ticks+1,next_poll=excluded.next_poll WHERE ticks<4 AND next_poll<=? RETURNING ticks",[a.attempt_id,now+15000,now]).first();
 if(!claim)return {...view(a),scheduler:'POLL_LIMIT_OR_NOT_DUE'};
 if(!a.consumed&&a.state==='DISPATCH_INTENT_COMMITTED')return dispatchPilotOnce(c.db,a,c.policy,c.app,{clock,...(fetcher?{fetcher}:{})});
 if(!a.consumed)return view(a);
 a=await observePilotRun(c.db,a,c.policy,{...(fetcher?{fetcher}:{})})??await read(c);
 // ONLY a trusted internal independent containment verifier may supply this
 // proof. The actual hosted path does not configure one; remains pending.
 if(a.state==='TERMINATION_PENDING'&&verifier){
  const proof=await verifier(a);
  if(proof)a=await L.confirmCloudTermination(c.db,a,proof)??await read(c);
 }
 return view(a);
}
