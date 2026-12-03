// AGW12: actual D1 emulator metadata; synthetic runner observations, no hosted D1.
import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import {mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {Miniflare,createFetchMock} from 'miniflare';
import * as baseline from './.agw13-usage-baseline.mjs';
import * as candidate from '../cloud-dispatch-ledger.mjs';
const now=1000, cycles=32, polls=4;
const hash=s=>createHash('sha256').update(s).digest('hex');
const metric=()=>({queries:0,rows_read:0,rows_written:0,sql_duration_ms:0,max_size_after:0});
async function measure(L,label){
 const dir=mkdtempSync(join(tmpdir(),'agw12-d1-'));
 const mock=createFetchMock();mock.disableNetConnect();
 const mf=new Miniflare({modules:true,script:"export default {fetch(){return new Response('fixture')}}",compatibilityDate:'2026-08-06',d1Databases:['DB'],d1Persist:join(dir,'d1'),fetchMock:mock});
 const total=metric(), repeated=metric();let current=total;
 const record=r=>{const m=r.meta;assert.ok(m&&Number.isFinite(m.rows_read)&&Number.isFinite(m.rows_written),'D1 metadata unavailable');for(const target of current===total?[total]:[total,current]){target.queries++;target.rows_read+=m.rows_read;target.rows_written+=m.rows_written;target.sql_duration_ms+=Number(m.duration??0);target.max_size_after=Math.max(target.max_size_after,Number(m.size_after??0));}};
 try{
  await mf.ready;const raw=await mf.getD1Database('DB');
  const db={prepare(sql){return {bind(...args){const stmt=raw.prepare(sql).bind(...args);return {first:async()=>{const r=await stmt.all();record(r);return r.results[0]??null;},run:async()=>{const r=await stmt.run();record(r);return r;}};}}}};
  await L.initializeCloudLedger(db);
  const resources=Object.fromEntries(L.RESOURCES.map(k=>[k,['artifact_bytes','cost_microusd'].includes(k)?0:k==='slots'?1:k==='d1_writes'?48:k==='d1_reads'?4096:100]));
  const limits=Object.fromEntries(L.RESOURCES.map(k=>[k,resources[k]*cycles*2]));
  assert.equal(await L.configureCloudBudget(db,'system',1,6000,limits),true);
  assert.equal(await L.configureCloudBudget(db,'owner/alpha',1,6000,limits),true);
  if(L.configureCloudDailyBudget)for(const s of ['system','owner/alpha'])assert.equal(await L.configureCloudDailyBudget(db,s,1,0,6000,limits),true);
  const before=process.cpuUsage(),start=performance.now();const lat=[];
  for(let i=0;i<cycles;i++){
   const t=performance.now();
   const p={owner:'owner',project:'alpha',logical_id:randomUUID(),attempt_id:randomUUID(),generation:1,authorization_revision:1,repository_id:1471469300,workflow_id:999,ref:'feature/qualification',head:'a'.repeat(40),tree:'b'.repeat(40),operation:'fixed-arithmetic-v1',operation_fingerprint:L.fixedOperationFingerprint,deadline_ms:5000,budget_revision:1,resources};
   assert.equal(await L.registerCloudAuthorization(db,p,now),true);
   let a=(await L.commitCloudIntent(db,p,now)).attempt;assert.ok(a);
   a=await L.claimDispatchOnce(db,a,now);assert.equal(a.consumed,1);
   a=await L.reconcileCloudRun(db,a,[],{complete:true});assert.equal(a.state,'RECOVERY_PENDING');
   current=repeated;for(let j=0;j<polls;j++)a=await L.reconcileCloudRun(db,a,[],{complete:true});current=total;
   const run={id:1000+i,run_attempt:1,repository_id:p.repository_id,workflow_id:p.workflow_id,event:'workflow_dispatch',head_branch:p.ref,head_sha:p.head,tree:p.tree,display_title:L.correlationTitle(a),operation_fingerprint:p.operation_fingerprint,status:'in_progress',conclusion:null};
   a=await L.reconcileCloudRun(db,a,[run],{complete:true});
   current=repeated;for(let j=0;j<polls;j++)a=await L.reconcileCloudRun(db,a,[run],{complete:true});current=total;
   a=await L.claimCloudExecutionOnce(db,a,run,now);assert.equal(a.execution_claimed,1);
   const completed={...run,status:'completed',conclusion:'success'};
   a=await L.reconcileCloudRun(db,a,[completed],{complete:true});
   const proof={run:completed,conclusion:'success',platform_terminal:true,physical_termination:false,verification_scope:'platform_terminal_only',output_sha256:hash('42'),evidence_sha256:hash('isolated fixture, not physical proof')};
   a=await L.confirmCloudTermination(db,a,proof);assert.equal(a.slot_released,0);
   current=repeated;for(let j=0;j<polls;j++)a=await L.confirmCloudTermination(db,a,proof);current=total;
   a=await L.confirmCloudTermination(db,a,{...proof,physical_termination:true,verification_scope:'independent_containment'});assert.equal(a.state,'TERMINATION_CONFIRMED');
   a=await L.beginCloudVerification(db,a);a=await L.finishCloudVerification(db,a,a.receipt_sha256);assert.equal(a.state,'SUCCEEDED');assert.equal(a.slot_released,1);
   lat.push(performance.now()-t);
  }
  const elapsed=performance.now()-start,cpu=process.cpuUsage(before);lat.sort((a,b)=>a-b);
  const result={label,cycles,polls_per_state:polls,total,repeated,elapsed_ms:elapsed,client_cpu_ms:(cpu.user+cpu.system)/1000,p50_ms:lat[Math.floor(lat.length/2)],p95_ms:lat[Math.ceil(lat.length*.95)-1],external_calls:0,scope:'local D1 emulator; CPU client only; mock proof'};
  console.log('AGW13_USAGE_METRIC='+JSON.stringify(result));return result;
 }finally{await mf.dispose();rmSync(dir,{recursive:true,force:true});}
}
const old=await measure(baseline,'exact-parent'),neu=await measure(candidate,'candidate');
assert.equal(old.repeated.rows_written,0);assert.equal(neu.repeated.rows_written,0);
assert.ok(neu.total.rows_read<old.total.rows_read,'materialized aggregation must reduce D1 rows read');
console.log('AGW13_USAGE_RESOURCE_PASS');
