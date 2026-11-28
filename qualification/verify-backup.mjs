import assert from "node:assert/strict";
import {writeFile} from "node:fs/promises";
import {canonical,deploymentMetadata} from "./backup-evidence.mjs";
import {artifactJSON,actions,checkRun,namedJob,workflows,isDigest,numericId,repositoryId} from "./actions-evidence.mjs";
import {readExactSnapshot} from "./d1-snapshot.mjs";
import {checkRemoteIntegrity,databaseIdentity,deployment,fixedEnvironment,maxSqlBytes,previewId,query,snapshotSummary,sourceId,unboundRestore,uuid} from "./production-backup.mjs";

export function validateProducer(proof,{sha,runId,now=Date.now()}){
 const parse=value=>typeof value==="string"?Date.parse(value):NaN;
 const start=parse(proof?.timestamp),end=parse(proof?.completed_at);
 assert.ok(Number.isFinite(start)&&Number.isFinite(end)&&end>=start&&now-end<=3600000&&end<=now+10000,"backup evidence freshness");
 assert.ok(proof.status==="PARTIAL"&&proof.roundtrip_complete===true&&proof.sha===sha&&proof.run===String(runId)
  &&proof.repository_id===repositoryId&&proof.source===sourceId,"backup evidence run or source");
 assert.ok(uuid.test(proof.restore_id)&&![sourceId,previewId].includes(proof.restore_id),"restore identity");
 const validFile=item=>Number.isSafeInteger(item?.bytes)&&item.bytes>0&&item.bytes<=maxSqlBytes&&isDigest(item.sha256);
 assert.ok(validFile(proof.native)&&validFile(proof.backup)&&typeof proof.native.bookmark==="string"&&proof.native.bookmark.length>0,"export evidence");
 assert.ok(typeof proof.native.exact==="boolean"&&(proof.native.exact?
  proof.backup.method==="cloudflare_native_export"&&proof.native.sha256===proof.backup.sha256&&proof.native.bytes===proof.backup.bytes:
  proof.backup.method==="d1_query_snapshot_and_typed_sql"),"backup method evidence");
 const sample=proof.source_snapshot;
 assert.ok(isDigest(sample?.sha256)&&isDigest(sample.schema_sha256)&&Object.keys(sample.tables||{}).length>0
  &&Object.values(sample.tables).every(t=>Number.isSafeInteger(t.rows)&&t.rows>=0&&isDigest(t.sha256)),"snapshot evidence");
 assert.ok(canonical(sample)===canonical(proof.dump_snapshot)&&canonical(sample)===canonical(proof.restore_snapshot),"source, archive and restore disagree");
 assert.ok(deploymentMetadata(proof.production_before)&&deploymentMetadata(proof.production_after)
  &&canonical(proof.production_before)===canonical(proof.production_after),"production changed");
 assert.ok(numericId(proof.preview?.run_id)&&numericId(proof.preview.job_id)&&numericId(proof.preview.artifact_id)
  &&/^sha256:[0-9a-f]{64}$/.test(proof.preview.digest),"Preview provenance omitted");
}

async function producerFromRun(api,sha,runId,{active=false}={}){
 const run=await api.get("/actions/runs/"+runId);
 checkRun(run,workflows.backup,sha,{active,events:["push","workflow_dispatch"]});
 const job=await namedJob(api,run,"backup",["Create isolated backup","Upload backup evidence"]);
 const evidence=await artifactJSON(api,run,job,"backup-evidence","backup-evidence.json");
 validateProducer(evidence.payload,{sha,runId:run.id});
 assert.ok(Date.parse(evidence.payload.timestamp)>=Date.parse(job.started_at)
  &&Date.parse(evidence.payload.completed_at)<=Date.parse(job.completed_at)+1000,"backup evidence job time");
 return {run,job,evidence};
}

export function verifyReceipt(receipt,proof,{sha,run,producer,verifier,now=Date.now()}){
 const at=Date.parse(receipt?.verified_at);
 assert.ok(receipt?.status==="PASS"&&receipt.sha===sha&&receipt.run_id===run.id&&receipt.attempt===run.run_attempt
  &&receipt.verifier_job===verifier.name&&receipt.producer_job_id===producer.job.id
  &&receipt.producer_artifact_id===producer.evidence.artifact_id&&receipt.producer_digest===producer.evidence.digest,"independent receipt identity");
 assert.ok(Number.isFinite(at)&&at<=now+10000&&now-at<=3600000
  &&at>=Date.parse(verifier.started_at)&&at<=Date.parse(verifier.completed_at)+1000,"receipt freshness");
 assert.ok(receipt.source===sourceId&&receipt.restore_id===proof.restore_id
  &&receipt.snapshot_sha256===proof.source_snapshot.sha256&&receipt.schema_sha256===proof.source_snapshot.schema_sha256
  &&canonical(receipt.deployment)===canonical(proof.production_after),"independent receipt content");
}

export async function verifyRecordedBackup(api,sha,runId){
 const producer=await producerFromRun(api,sha,runId);
 const {run,evidence}=producer;
 const verifier=await namedJob(api,run,"independent-verification",["Independently verify Cloudflare snapshots","Upload independent receipt"]);
 assert.notEqual(verifier.id,producer.job.id);
 const receipt=await artifactJSON(api,run,verifier,"backup-verification","backup-verification.json");
 verifyReceipt(receipt.payload,evidence.payload,{sha,run,producer,verifier});
 return {producer,receipt,verifier};
}

async function verifyLive(){
 const sha=process.env.GITHUB_SHA,runId=Number(process.env.GITHUB_RUN_ID);
 fixedEnvironment();
 assert.ok(numericId(runId));
 const api=actions(process.env.GITHUB_TOKEN);
 let stage="actions_provenance";
 try{
  const {run,job,evidence}=await producerFromRun(api,sha,runId,{active:true});
  const p=evidence.payload;
  stage="cloudflare_identity";
  await databaseIdentity(sourceId,"execution-guard-db");
  await databaseIdentity(p.restore_id,"execution-guard-backup-"+run.id);
  await unboundRestore(p.restore_id);
  const before=await deployment();
  assert.equal(canonical(before),canonical(p.production_before));
  stage="source_snapshot_read";
  const source=await readExactSnapshot(sql=>query(sourceId,sql));
  stage="source_snapshot_match";
  assert.ok(canonical(snapshotSummary(source))===canonical(p.source_snapshot),"source snapshot changed");
  stage="restore_snapshot_read";
  const restored=await readExactSnapshot(sql=>query(p.restore_id,sql));
  stage="restore_snapshot_match";
  assert.ok(canonical(snapshotSummary(restored))===canonical(p.source_snapshot),"restore snapshot differs");
  stage="restore_integrity";
  await checkRemoteIntegrity(p.restore_id);
  stage="deployment_check";
  const after=await deployment();
  assert.equal(canonical(after),canonical(before));
  const receipt={status:"PASS",sha,run_id:run.id,attempt:run.run_attempt,verifier_job:"independent-verification",
   producer_job_id:job.id,producer_artifact_id:evidence.artifact_id,producer_digest:evidence.digest,
   source:sourceId,restore_id:p.restore_id,snapshot_sha256:source.sha256,schema_sha256:source.catalog.schemaHash,
   deployment:after,verified_at:new Date().toISOString()};
  await writeFile("backup-verification.json",JSON.stringify(receipt),{mode:0o600});
  console.log("EG_BACKUP_VERIFIER "+JSON.stringify(receipt));
 }catch(e){
  console.log("EG_BACKUP_VERIFIER "+JSON.stringify({sha,run_id:runId,status:"BLOCKED",stage,
   http:e.http??null,query_stage:e.stage??null,error_codes:e.codes??[],reason:e.code==="ERR_ASSERTION"&&/^[A-Za-z0-9 _-]{1,100}$/.test(e.message)?e.message:undefined}));
  process.exitCode=1;
 }
}
if(process.argv[1]?.endsWith("/verify-backup.mjs"))await verifyLive();
