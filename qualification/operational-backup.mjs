import assert from "node:assert/strict";
import {writeFile} from "node:fs/promises";
import {canonical,digest} from "./backup-evidence.mjs";
import {actions,namedJob,artifactJSON,repositoryId,isDigest} from "./actions-evidence.mjs";
import {readExactSnapshot,typedSqlDump} from "./d1-snapshot.mjs";
import {cf,query,sourceId,previewId,deployment,databaseIdentity,unboundRestore,currentBookmark,snapshotSummary,dataDomain,nativeExport,localRestore,importIsolated,checkRemoteIntegrity,productionRestoreName,uuid,maxSqlBytes} from "./production-backup.mjs";

const branch="qualification/eg060-production",main="750471047faae58a8874de7915d7bc11819165de";
const candidate="c248e177613b75111f10d32d67cf309406160ca1",version="d22e328d-1dea-41e2-ae6b-bb1f9f671ece";
const sourceFixture="3e05216a-d805-4b0e-af41-f57df7d71430",retainedFixture="b26f316a-a47c-4266-a553-a580fc6568a0";
const golden="bbdd7e30c863d7588d563d5137690ba391b2c659504d4aa495f12babd1a1f990";
const runId=Number(process.env.GITHUB_RUN_ID),attempt=Number(process.env.GITHUB_RUN_ATTEMPT),sha=process.env.GITHUB_SHA;
const api=actions(process.env.GITHUB_TOKEN),manage=process.env.CLOUDFLARE_MANAGEMENT_TOKEN;
const snapshot=id=>readExactSnapshot(sql=>query(id,sql));
const equal=(a,b,message)=>assert.equal(canonical(a),canonical(b),message);
const out={status:"BLOCKED",repository_id:repositoryId,run_id:runId,attempt,sha,main,source:sourceId};
let stage="identity";
async function identity(){
 assert.equal(process.env.GITHUB_REPOSITORY,"19wolfalone92/Execution-Guard");
 assert.equal(process.env.GITHUB_REF,"refs/heads/"+branch);
 assert.equal(process.env.CLOUDFLARE_ACCOUNT_ID,"04b45c9393f4e12159c6b8118ec54791");
 assert.equal(process.env.EG_RELEASE_DATA_DOMAIN_APPROVED_SHA,candidate);
 const head=await api.get("/branches/main"),commit=await api.get("/git/commits/"+main);
 assert.equal(head.commit.sha,main);assert.equal(commit.tree.sha,"ac3e3487b7a49bcae06e15e91a03965777a63917");
 await databaseIdentity(sourceId,"execution-guard-db");
 const active=await deployment();
 assert.ok(active.length===1&&active[0].versions.length===1&&active[0].versions[0].id===version&&active[0].versions[0].percentage===100);
 return active;
}
async function releaseOneApprovedSyntheticSlot(list){
 if((list.info?.total_count??list.result.length)<10)return {performed:false,reason:"slot already free"};
 assert.equal(process.env.EG_APPROVED_SYNTHETIC_SOURCE_CLEANUP,sourceFixture,"specific owner approval absent");
 await databaseIdentity(sourceFixture,"execution-guard-qual-46184009584-source");
 await databaseIdentity(retainedFixture,"execution-guard-qual-46184260434-restore");
 await unboundRestore(sourceFixture);await unboundRestore(retainedFixture);
 const [a,b]=await Promise.all([snapshot(sourceFixture),snapshot(retainedFixture)]);
 assert.equal(a.sha256,golden);assert.equal(b.sha256,golden);
 assert.deepEqual(Object.keys(a.tables).sort(),["fixture","parent"]);
 const removed=await cf("/d1/database/"+sourceFixture,manage,"DELETE");
 assert.ok(removed.ok,"approved synthetic source cleanup failed");
 const kept=await snapshot(retainedFixture);assert.equal(kept.sha256,golden);
 return {performed:true,source:sourceFixture,retained:retainedFixture,sha256:golden,production_backups_deleted:0};
}
function validateProof(p,job){
 assert.ok(p.status==="PARTIAL"&&p.roundtrip_complete&&p.sha===sha&&p.main===main&&p.repository_id===repositoryId&&p.run_id===runId&&p.attempt===attempt&&p.source===sourceId,"producer identity");
 const start=Date.parse(p.timestamp),end=Date.parse(p.completed_at);
 assert.ok(start>=Date.parse(job.started_at)&&end>=start&&end<=Date.parse(job.completed_at)+1000&&end<=Date.now()+10000&&Date.now()-end<=3600000,"producer freshness");
 assert.ok(uuid.test(p.restore_id)&&![sourceId,previewId,sourceFixture,retainedFixture].includes(p.restore_id)&&p.restore_name===productionRestoreName(runId,attempt),"restore identity");
 assert.ok(isDigest(p.backup?.sha256)&&p.backup.bytes>0&&p.backup.bytes<=maxSqlBytes,"backup digest");
 equal(p.source_snapshot,p.dump_snapshot,"local snapshot");equal(p.source_snapshot,p.restore_snapshot,"remote snapshot");
 equal(p.production_before,p.production_after,"deployment changed");
}
try{
 out.production_before=await identity();
 if(process.argv[2]==="produce"){
  assert.ok(manage);
  stage="capacity";
  const list=await cf("/d1/database?per_page=100");assert.ok(list.ok&&Array.isArray(list.result));
  out.approved_cleanup=await releaseOneApprovedSyntheticSlot(list);
  const free=await cf("/d1/database?per_page=100");assert.ok(free.ok&&(free.info?.total_count??free.result.length)<10,"no free restore slot");
  out.timestamp=new Date().toISOString();out.bookmark_before=await currentBookmark();
  stage="source_exact_snapshot";
  const source=await snapshot(sourceId);out.source_snapshot=snapshotSummary(source);out.domain=dataDomain(source);
  stage="full_export";
  const native=await nativeExport(manage);out.native={bytes:native.sql.length,sha256:digest(native.sql),bookmark:native.bookmark};
  assert.equal((await snapshot(sourceId)).sha256,source.sha256,"source changed across export");
  let nativeRestored;try{nativeRestored=await localRestore(native.sql);}catch{}
  const exact=nativeRestored?.sha256===source.sha256,sql=exact?native.sql:typedSqlDump(source);
  out.backup={method:exact?"cloudflare_native_export":"d1_query_snapshot_and_typed_sql",sha256:digest(sql),bytes:sql.length};
  out.dump_snapshot=await localRestore(sql);equal(out.dump_snapshot,out.source_snapshot,"local restore mismatch");
  stage="isolated_restore";
  const name=productionRestoreName(runId,attempt),created=await cf("/d1/database",manage,"POST",{name});
  const id=created.result?.uuid||created.result?.id;
  assert.ok(created.ok&&created.result.name===name&&uuid.test(id)&&![sourceId,previewId].includes(id));
  out.restore_id=id;out.restore_name=name;await databaseIdentity(id,name);
  await importIsolated(id,name,sql,manage);await checkRemoteIntegrity(id);await unboundRestore(id);
  out.restore_snapshot=snapshotSummary(await snapshot(id));equal(out.restore_snapshot,out.source_snapshot,"remote restore mismatch");
  assert.equal((await snapshot(sourceId)).sha256,source.sha256,"source changed during restore");
  out.production_after=await deployment();equal(out.production_before,out.production_after,"production changed");
  out.status="PARTIAL";out.reason="independent_verifier_required";out.roundtrip_complete=true;out.completed_at=new Date().toISOString();
 }else if(process.argv[2]==="verify"){
  stage="independent_provenance";
  const run=await api.get("/actions/runs/"+runId),workflow=await api.get("/actions/workflows/operational-backup.yml");
  assert.ok(run.repository.id===repositoryId&&run.head_repository.id===repositoryId&&run.head_branch===branch&&run.head_sha===sha&&run.run_attempt===attempt&&run.workflow_id===workflow.id&&run.path===".github/workflows/operational-backup.yml"&&run.event==="push","workflow origin");
  assert.ok(["in_progress","completed"].includes(run.status)&&Date.parse(run.run_started_at)<=Date.now()+10000&&Date.now()-Date.parse(run.run_started_at)<3600000,"run stale");
  const job=await namedJob(api,run,"producer",["Create current isolated backup","Upload producer evidence"]);
  const evidence=await artifactJSON(api,run,job,"operational-backup-a"+attempt,"operational-backup.json",{expectedBranch:branch});
  const p=evidence.payload;validateProof(p,job);
  stage="independent_source_and_restore_read";
  await databaseIdentity(p.restore_id,p.restore_name);await unboundRestore(p.restore_id);
  equal(await deployment(),p.production_after,"deployment differs");
  const original=await snapshot(sourceId),restored=await snapshot(p.restore_id);
  equal(snapshotSummary(original),p.source_snapshot,"source changed");equal(snapshotSummary(restored),p.source_snapshot,"restore differs");
  equal(dataDomain(original),p.domain,"source domain differs");equal(dataDomain(restored),p.domain,"restore domain differs");
  await checkRemoteIntegrity(p.restore_id);equal(await deployment(),p.production_after,"deployment changed");
  out.status="PASS";out.producer_job_id=job.id;out.producer_artifact_id=evidence.artifact_id;out.producer_digest=evidence.digest;
  out.restore_id=p.restore_id;out.restore_name=p.restore_name;out.snapshot=snapshotSummary(original);out.domain=p.domain;
  out.backup=p.backup;out.verified_at=new Date().toISOString();out.deployment=p.production_after;
 }else throw Error("unsupported mode");
}catch(e){out.status="BLOCKED";out.stage=stage;out.http=e.http??null;out.codes=e.codes??[];out.reason=e.code==="ERR_ASSERTION"?String(e.message).split("\n")[0].slice(0,100):e.name;process.exitCode=1;}
const file=process.argv[2]==="verify"?"operational-verification.json":"operational-backup.json";
await writeFile(file,JSON.stringify(out),{mode:0o600});
console.log("EG_OPERATIONAL_BACKUP "+JSON.stringify(out));
