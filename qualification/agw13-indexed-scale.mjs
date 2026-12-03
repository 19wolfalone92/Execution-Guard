// AGW13 resource curve, exact AGW12 ledger, real D1 emulator counters.
// Synthetic prior-day terminal rows; 10 new admissions per historical size.
// No production data, no actual dispatch, no network.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {Miniflare,createFetchMock} from 'miniflare';
import * as L from '../cloud-dispatch-ledger.mjs';
import {verifyCloudAccounting} from '../cloud-usage-accounting.mjs';
const now=86401000,day=86400000,until=86406000;
const resources=Object.fromEntries(L.RESOURCES.map(k=>[k,['artifact_bytes','cost_microusd'].includes(k)?0:k==='slots'?1:k==='d1_writes'?48:k==='d1_reads'?1024:100]));
const limits=Object.fromEntries(L.RESOURCES.map(k=>[k,['artifact_bytes','cost_microusd'].includes(k)?0:1000000000]));
const daily={...limits,d1_writes:50000,d1_reads:2500000};
for(const n of [32,100,1000,10000]){
 const dir=mkdtempSync(join(tmpdir(),'agw13-scale-')),mock=createFetchMock();mock.disableNetConnect();
 const mf=new Miniflare({modules:true,script:"export default {fetch(){return new Response('fixture')}}",compatibilityDate:'2026-08-06',d1Databases:['DB'],d1Persist:join(dir,'d1'),fetchMock:mock});
 try{
  await mf.ready;const raw=await mf.getD1Database('DB');
  let sample=null;const record=r=>{if(sample){assert.ok(Number.isFinite(r.meta.rows_read)&&Number.isFinite(r.meta.rows_written));sample.reads+=r.meta.rows_read;sample.writes+=r.meta.rows_written;sample.queries++;sample.sql_ms+=Number(r.meta.duration??0);sample.size=Math.max(sample.size,Number(r.meta.size_after??0));}};
  const db={prepare(sql){return {bind(...args){const s=raw.prepare(sql).bind(...args);return {first:async()=>{const r=await s.all();record(r);return r.results[0]??null},run:async()=>{const r=await s.run();record(r);return r}}}}}};
  await L.initializeCloudLedger(db);
  for(const scope of ['system','owner/alpha']){assert.ok(await L.configureCloudBudget(db,scope,1,until,limits));assert.ok(await L.configureCloudDailyBudget(db,scope,1,day,until,daily));}
  const seed=await raw.prepare("WITH RECURSIVE seq(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM seq WHERE i<?) INSERT INTO eg_cloud_attempt(attempt_id,owner,project,logical_id,generation,authorization_revision,fence,permit_json,resources_json,deadline,state,version,slot_released) SELECT printf('history-%d',i),'owner',CASE WHEN i%2=0 THEN 'alpha' ELSE 'beta' END,printf('logical-%d',i),1,1,printf('%064x',i),'{}',?,5000,'SUCCEEDED',9,1 FROM seq").bind(n,JSON.stringify(resources)).run();
  assert.equal((await raw.prepare('SELECT count(*) n FROM eg_cloud_attempt').first()).n,n);
  const samples=[],cpu=process.cpuUsage();
  for(let i=0;i<10;i++){
   const p={owner:'owner',project:'alpha',logical_id:randomUUID(),attempt_id:randomUUID(),generation:1,authorization_revision:1,repository_id:1471469300,workflow_id:999,ref:'feature/qualification',head:'a'.repeat(40),tree:'b'.repeat(40),operation:'fixed-arithmetic-v1',operation_fingerprint:L.fixedOperationFingerprint,deadline_ms:86405000,budget_revision:1,resources};
   assert.equal(await L.registerCloudAuthorization(db,p,now),true);
   sample={reads:0,writes:0,queries:0,sql_ms:0,size:0};const t=performance.now();
   const v=await L.commitCloudIntent(db,p,now);sample.wall_ms=performance.now()-t;samples.push(sample);sample=null;
   assert.equal(v.outcome,'COMMITTED');const cancelled=await L.requestCloudCancellation(db,v.attempt);assert.equal((await L.finalizeUnclaimedCancellation(db,cancelled)).state,'CANCELLED');
  }
  const elapsedCpu=process.cpuUsage(cpu);
  const sort=samples.map(x=>x.wall_ms).sort((a,b)=>a-b);
  assert.ok(samples.every(x=>x.reads<=resources.d1_reads),'indexed admission exceeds reserved reads');assert.equal(await verifyCloudAccounting(db),true);
  console.log('AGW13_INDEXED_SCALE='+JSON.stringify({history:n,samples:samples.length,reads_min:Math.min(...samples.map(x=>x.reads)),reads_max:Math.max(...samples.map(x=>x.reads)),writes_max:Math.max(...samples.map(x=>x.writes)),queries_max:Math.max(...samples.map(x=>x.queries)),p50_ms:(sort[4]+sort[5])/2,p95_ms:sort[9],size_max:Math.max(...samples.map(x=>x.size)),client_cpu_ms:(elapsedCpu.user+elapsedCpu.system)/1000,seed_rows_written:seed.meta.rows_written,reserved_d1_reads:resources.d1_reads,scope:'admission only; excludes seed, authorization and cancellation; D1 emulator'}));
 }finally{await mf.dispose();rmSync(dir,{recursive:true,force:true});}
}
console.log('AGW13_INDEXED_SCALE_PASS');
