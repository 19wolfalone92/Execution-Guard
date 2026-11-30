import assert from "node:assert/strict";
import {readFile,writeFile,mkdtemp,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {spawnSync} from "node:child_process";
import {actions,checkRun,namedJob,workflows} from "./actions-evidence.mjs";
import {verifyRecordedBackup} from "./verify-backup.mjs";
import {canonical,digest} from "./backup-evidence.mjs";
import {readExactSnapshot} from "./d1-snapshot.mjs";
import {cf,deployment,query,sourceId,previewId,snapshotSummary,qualifiedPreviewBackup,verifyLiveOwnerQualification,dataDomain} from "./production-backup.mjs";

const candidate="c248e177613b75111f10d32d67cf309406160ca1";
const baseline="a61f1061b91dbabce2bb3ccf66ba710589b21808";
const repo="19wolfalone92/Execution-Guard";
const account="04b45c9393f4e12159c6b8118ec54791";
const api=actions(process.env.GITHUB_TOKEN);
const out={candidate,status:"BLOCKED",mode:"readiness",checked_at:new Date().toISOString()};
let stage="identity",oldDeployment,promoted=false,temp;
function run(args,options={}){
 const r=spawnSync("./node_modules/.bin/wrangler",args,{encoding:"utf8",timeout:150000,maxBuffer:2*1024*1024,
  env:{...process.env,CLOUDFLARE_API_TOKEN:process.env.CLOUDFLARE_MANAGEMENT_TOKEN,WRANGLER_SEND_METRICS:"false",CI:"true"},...options});
 assert.equal(r.status,0,"Wrangler operation failed");
 return r.stdout||"";
}
async function get(url,options={}){
 const r=await fetch(url,{redirect:"manual",signal:AbortSignal.timeout(20000),...options});
 return {status:r.status,body:await r.json().catch(()=>null)};
}
async function fetchProof(job){
 const r=await api.request("/actions/jobs/"+job.id+"/logs",{redirect:"manual"});
 assert.equal(r.status,302,"preflight logs");
 const url=new URL(r.headers.get("location"));
 assert.ok(url.protocol==="https:"&&!url.username&&!url.password);
 const res=await fetch(url,{redirect:"follow",signal:AbortSignal.timeout(20000)});
 assert.ok(res.ok);
 const log=await res.text();
 const line=log.split("\n").find(x=>x.includes("EG_RELEASE_PREFLIGHT {"));
 assert.ok(line,"preflight receipt");
 return JSON.parse(line.slice(line.indexOf("{")));
}
async function assertLegacy(snapshot){
 const current=await readExactSnapshot(sql=>query(sourceId,sql));
 for(const [name,fp] of Object.entries(snapshot.tables))assert.equal(canonical(current.tables[name]),canonical(fp),"legacy table changed");
 const oldSchema=snapshot.catalog.schema;
 assert.equal(canonical(current.catalog.schema.filter(row=>oldSchema.some(old=>old.type===row.type&&old.name===row.name))),canonical(oldSchema),"legacy schema changed");
 return current;
}
try{
 assert.equal(process.env.GITHUB_REPOSITORY,repo);
 assert.equal(process.env.GITHUB_REF,"refs/heads/release/eg060-controlled");
 assert.equal(process.env.CLOUDFLARE_ACCOUNT_ID,account);
 assert.equal(process.env.EG_RELEASE_DATA_DOMAIN_APPROVED_SHA,candidate);
 assert.ok(process.env.CLOUDFLARE_MANAGEMENT_TOKEN&&process.env.EG_PREVIEW_GITHUB_READ_TOKEN);
 const config=JSON.parse(await readFile("wrangler.jsonc","utf8"));
 assert.equal(config.name,"execution-guard");
 assert.equal(config.d1_databases[0].database_id,sourceId);
 assert.equal(config.kv_namespaces[0].id,"d3767e65d3924038abb362c607a4dcf3");
 const settings=await cf("/workers/scripts/execution-guard/settings");
 const bindings=settings.result?.bindings;
 assert.ok(settings.ok&&Array.isArray(bindings));
 assert.ok(bindings.some(b=>b.name==="DB"&&b.id===sourceId||b.name==="DB"&&b.database_id===sourceId),"production D1 binding");
 assert.ok(bindings.some(b=>b.name==="OAUTH_KV"&&(b.namespace_id||b.id)==="d3767e65d3924038abb362c607a4dcf3"),"production KV binding");
 for(const name of ["EG_OWNER_GITHUB_ID","GITHUB_CLIENT_ID","GITHUB_CLIENT_SECRET"])assert.ok(bindings.some(b=>b.name===name),"OAuth binding absent");
 oldDeployment=await deployment();out.previous=oldDeployment;
 stage="current_read_only_observation";
 out.current_bookmark=(await cf("/d1/database/"+sourceId+"/time_travel/bookmark")).result?.bookmark;
 const observed=await readExactSnapshot(sql=>query(sourceId,sql));
 out.current_snapshot=snapshotSummary(observed);
 out.current_domain=dataDomain(observed);
 out.matches_last_verified_snapshot=observed.sha256==="e59cce7c6d9b00d97041d4e195819e94244150baa5f0a55cc6e6ed7287bf7ddf";
 stage="read_owner_evidence";
 const receiptKey="eg-qualification-browser-d225fdec-205a-402b-8c9e-adf8252d0c44-p";
 const receiptProject=receiptKey.slice(0,-2);
 const [receiptRow]=await query(previewId,"SELECT value,revision FROM eg_checkpoints WHERE owner='336868992' AND project='"+receiptKey+"'");
 assert.ok(receiptRow);
 const ownerProof=JSON.parse(receiptRow.value);
 assert.ok(ownerProof.sha===candidate&&ownerProof.proof_project===receiptKey&&ownerProof.project===receiptProject);
 const toolStates=Object.values(ownerProof.tools||{});
 const wf="10950ade-364c-452d-be72-fb9ec2ca5ec3";
 const [workflow]=await query(previewId,"SELECT state FROM eg_workflows WHERE owner='336868992' AND project='"+receiptProject+"' AND id='"+wf+"'");
 const steps=await query(previewId,"SELECT state,result,evidence,attempts FROM eg_workflow_steps WHERE owner='336868992' AND project='"+receiptProject+"' AND workflow_id='"+wf+"'");
 out.historical_owner={receipt:receiptKey,revision:receiptRow.revision,sha:ownerProof.sha,version_id:ownerProof.version_id,
  checked_at:ownerProof.checked_at,state:ownerProof.state,tools:toolStates.filter(t=>t.valid===true&&!t.failed&&!t.blocked_dependency).length,
  schema:toolStates.filter(t=>t.schema===true).length,unauthorized_rejected:toolStates.filter(t=>t.unauthenticated===true).length,
  owner:ownerProof.owner_verified===true,pkce:ownerProof.pkce===true,state_validated:ownerProof.state_validated===true,refresh:ownerProof.refresh===true,rotation:ownerProof.refresh_rotation_observed===true,
  workflow_state:workflow?.state,verified_steps:steps.filter(s=>{try{return s.state==="SUCCEEDED"&&JSON.parse(s.result).verified===true&&JSON.parse(s.evidence).verified===true&&digest(s.result)===JSON.parse(s.evidence).result_sha256;}catch{return false;}}).length,
  first_attempts:steps.length===7&&steps.every(s=>s.attempts===1)};
 const activePreview=await get("https://audit-oauth-e2e-20261125-execution-guard.19wolf-alone92.workers.dev/qualification/version");
 out.current_preview=activePreview.body;
 const ownerRows=await query(previewId,"SELECT project,revision,value,updated_at FROM eg_checkpoints WHERE owner='336868992' AND project GLOB 'eg-qualification-browser-*-p' ORDER BY updated_at DESC LIMIT 10");
 out.recent_owner_receipts=ownerRows.map(row=>{
  let proof;
  try{proof=JSON.parse(row.value);}catch{return {receipt:row.project,malformed:true};}
  const at=Date.parse(proof.checked_at);
  return {receipt:row.project,revision:row.revision,persisted_at:row.updated_at,sha:proof.sha,version_id:proof.version_id,
   state:proof.state,checked_at:proof.checked_at,age_seconds:Number.isFinite(at)?Math.floor((Date.now()-at)/1000):null,
   matches_candidate:proof.sha===candidate,matches_current_version:proof.version_id===activePreview.body?.version_id,
   all_26:proof.all_tools_valid===true,positive_tools:Object.values(proof.tools||{}).filter(x=>x.valid===true&&!x.failed&&!x.blocked_dependency).length,
   owner:proof.owner_verified===true,pkce:proof.pkce===true,refresh:proof.refresh===true,rotation:proof.refresh_rotation_observed===true};
 });
 stage="final_release_preflight";
 const gate=await api.get("/actions/runs/"+process.env.GITHUB_RUN_ID);
 assert.ok(gate.head_branch==="release/eg060-controlled"&&gate.repository?.id===1471469300&&gate.path===".github/workflows/release-control.yml"&&gate.event==="push");
 const gateJob=await namedJob(api,gate,"preflight",["Verify current release conditions"]);
 const proof=await fetchProof(gateJob);
 assert.ok(proof.sha===candidate&&proof.status==="PASS"&&proof.blockers?.length===0&&Object.keys(proof.checks||{}).length===22&&Object.values(proof.checks).every(x=>x===true),"final gate not passed");
 assert.ok(Date.now()-Date.parse(proof.checked_at)<3600000,"stale preflight");
 const backup=await verifyRecordedBackup(api,candidate,proof.backup_provenance.run);
 const p=backup.producer.evidence.payload;
 await qualifiedPreviewBackup(api,candidate,p.preview.run_id);
 out.owner=await verifyLiveOwnerQualification(candidate);
 assert.equal(canonical(await deployment()),canonical(p.production_after));
 stage="current_snapshot";
 out.bookmark=(await cf("/d1/database/"+sourceId+"/time_travel/bookmark")).result?.bookmark;
 assert.ok(typeof out.bookmark==="string");
 const snapshot=await readExactSnapshot(sql=>query(sourceId,sql));
 assert.equal(canonical(snapshotSummary(snapshot)),canonical(p.source_snapshot),"production changed since backup");
 out.snapshot=snapshotSummary(snapshot);out.domain=dataDomain(snapshot);out.backup={run:backup.producer.run.id,restore:p.restore_id,producer:backup.producer.job.id,verifier:backup.verifier.id};
 stage="main_identity";
 const [main,head,pr]=await Promise.all([api.get("/commits/main"),api.get("/git/commits/"+candidate),api.get("/pulls/5")]);
 assert.equal(pr.head.sha,candidate);
 out.main=main.sha;
 if(main.sha===baseline){
  assert.equal(pr.state,"open");
  assert.equal(pr.merged,false);
  out.status="READY_TO_MERGE";
 }else{
  out.mode="production_deploy";
  assert.ok(pr.merged===true&&pr.merge_commit_sha===main.sha,"unexpected main");
  assert.equal(main.commit.tree.sha,head.tree.sha,"merge tree differs");
  const local=spawnSync("git",["rev-parse",candidate+"^{tree}"],{encoding:"utf8"});
  assert.equal(local.stdout.trim(),head.tree.sha,"qualified tree differs");
  const changed=spawnSync("git",["diff","--name-only",candidate,"HEAD"],{encoding:"utf8"});
  assert.equal(changed.status,0);
  assert.deepEqual(changed.stdout.trim().split("\n").sort(),[".github/workflows/release-control.yml","qualification/cleanup-test-d1.mjs","qualification/release-control.mjs","qualification/release-preflight-control.mjs"],"unexpected build changes");
  out.tree=head.tree.sha;out.gate={run:gate.id,attempt:gate.run_attempt,job:gateJob.id};
  stage="upload_version";
  temp=await mkdtemp(join(tmpdir(),"eg-release-"));
  const secrets=join(temp,"secrets.json");
  await writeFile(secrets,JSON.stringify({EG_GITHUB_READ_TOKEN:process.env.EG_PREVIEW_GITHUB_READ_TOKEN}),{mode:0o600});
  const upload=run(["versions","upload","--tag",main.sha,"--message","Qualified 0.6.0 "+candidate,"--secrets-file",secrets,"--keep-vars"]);
  const match=upload.match(/Worker Version ID:\s*([a-f0-9-]{36})|Version ID:\s*([a-f0-9-]{36})/);
  assert.ok(match,"version upload identity");
  out.version_id=match[1]||match[2];
  assert.equal(canonical(await deployment()),canonical(oldDeployment),"upload switched traffic");
  const version=await cf("/workers/scripts/execution-guard/versions/"+out.version_id);
  assert.ok(version.ok&&(version.result?.annotations?.["workers/tag"]||version.result?.metadata?.annotations?.["workers/tag"])===main.sha,"version SHA tag");
  stage="additive_migration";
  const code=await readFile("orchestrator.mjs","utf8");
  const block=code.match(/const statements = (\[[\s\S]*?\n  \]);/);
  assert.ok(block);
  const ddl=JSON.parse(block[1]);
  assert.ok(ddl.length===8&&ddl.every(sql=>/^CREATE (TABLE|INDEX) IF NOT EXISTS eg_/.test(sql)));
  const migration=await cf("/d1/database/"+sourceId+"/query",process.env.CLOUDFLARE_MANAGEMENT_TOKEN,"POST",{sql:ddl.join(";")+";"});
  assert.ok(migration.ok&&migration.result?.length===8&&migration.result.every(x=>x.success===true),"migration");
  await assertLegacy(snapshot);
  assert.equal(canonical(await deployment()),canonical(oldDeployment));
  stage="traffic_switch";
  promoted=true;
  run(["versions","deploy",out.version_id+"@100%","--yes"]);
  stage="production_smoke";
  const active=await deployment();
  assert.ok(active[0].versions.length===1&&active[0].versions[0].id===out.version_id&&active[0].versions[0].percentage===100);
  out.deployment=active;
  const host="https://execution-guard.19wolf-alone92.workers.dev";
  const health=await get(host+"/health");
  assert.ok(health.status===200&&health.body?.version==="0.6.0"&&health.body.database==="online"&&health.body.persistence_probe==="verified");
  const oauth=await get(host+"/.well-known/oauth-authorization-server");
  assert.ok(oauth.status===200&&oauth.body.issuer===host&&oauth.body.code_challenge_methods_supported.includes("S256"));
  const client=await get(host+"/oauth/client-info");
  assert.ok(client.status===200&&client.body.status==="ready");
  const unauthorized=await get(host+"/mcp-private",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({jsonrpc:"2.0",id:1,method:"tools/list"})});
  assert.equal(unauthorized.status,401);
  assert.equal((await get(host+"/qualification/tick",{method:"POST"})).status,404);
  const schedules=await cf("/workers/scripts/execution-guard/schedules");
  assert.ok(schedules.ok&&(Array.isArray(schedules.result)?schedules.result:schedules.result?.schedules||[]).some(s=>s.cron==="*/5 * * * *"));
  await assertLegacy(snapshot);
  out.health={version:health.body.version,database:health.body.database,oauth:"verified",unauthorized:401};
  out.status="PRODUCTION_RELEASED_QUALIFICATION_PARTIAL";
 }
}catch(error){
 out.status="BLOCKED";out.stage=stage;out.failure=error.code==="ERR_ASSERTION"?String(error.message).split("\n")[0].slice(0,100):error.name;
 if(promoted&&oldDeployment?.[0]?.versions?.length===1){
  try{
   run(["versions","deploy",oldDeployment[0].versions[0].id+"@100%","--yes"]);
   const current=await deployment();
   assert.equal(current[0].versions[0].id,oldDeployment[0].versions[0].id);
   const health=await get("https://execution-guard.19wolf-alone92.workers.dev/health");
   assert.ok(health.status===200&&health.body?.version==="0.5.0"&&health.body.database==="online");
   out.status="ROLLED_BACK";out.rollback=current;
  }catch{out.status="ROLLBACK_UNVERIFIED";}
 }
 process.exitCode=1;
}finally{
 if(temp)await rm(temp,{recursive:true,force:true});
 await writeFile("release-control-evidence.json",JSON.stringify(out));
 console.log("EG_CONTROLLED_RELEASE "+JSON.stringify(out));
}

// Controlled promotion after verified merge 750471047faae58a8874de7915d7bc11819165de.
