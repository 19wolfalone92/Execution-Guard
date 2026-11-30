import assert from "node:assert/strict";
import {mkdtemp,writeFile,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {spawnSync} from "node:child_process";
import {digest} from "./backup-evidence.mjs";

export const repo="19wolfalone92/Execution-Guard",repositoryId=1471469300;
export const branch="audit/oauth-e2e-20261125";
export const workflows={
 backup:{id:430417423,path:".github/workflows/production-backup.yml"},
 previewBackup:{id:434026472,path:".github/workflows/preview-backup.yml"},
 preview:{id:430221037,path:".github/workflows/preview-http.yml"},
 oauth:{id:430153127,path:".github/workflows/oauth-qualification.yml"},
 tests:{id:430060935,path:".github/workflows/qualification.yml"}
};
export const isCommit=value=>typeof value==="string"&&/^[a-f0-9]{40}$/.test(value);
export const isDigest=value=>typeof value==="string"&&/^[a-f0-9]{64}$/.test(value);
export const numericId=value=>Number.isSafeInteger(value)&&value>0;

export function actions(token){
 assert.ok(token,"missing Actions read token");
 const request=(path,options={})=>fetch("https://api.github.com/repos/"+repo+path,{
  ...options,signal:AbortSignal.timeout(30000),headers:{Authorization:"Bearer "+token,Accept:"application/vnd.github+json","X-GitHub-Api-Version":"2022-11-28"}
 });
 const get=async path=>{
  const r=await request(path,{redirect:"error"});
  if(!r.ok)throw Object.assign(Error("GitHub evidence metadata unavailable"),{http:r.status,operation:path.split("?")[0].split("/").slice(1,3).join("/")});
  return r.json();
 };
 return {get,request};
}

export function checkRun(run,workflow,sha,{active=false,events=["push"],maxAge=3600000,now=Date.now()}={}){
 assert.ok(numericId(run?.id)&&run.workflow_id===workflow.id&&run.path===workflow.path
  &&run.repository?.id===repositoryId&&run.head_repository?.id===repositoryId
  &&run.head_branch===branch&&isCommit(sha)&&run.head_sha===sha&&events.includes(run.event),"workflow identity");
 assert.ok(active?run.status==="in_progress"||run.status==="completed":run.status==="completed"&&run.conclusion==="success","workflow conclusion");
 const start=Date.parse(run.run_started_at),updated=Date.parse(run.updated_at);
 assert.ok(Number.isFinite(start)&&Number.isFinite(updated)&&start<=updated&&updated<=now+10000&&now-start<=maxAge,"workflow freshness");
 assert.ok(Number.isSafeInteger(run.run_attempt)&&run.run_attempt>0,"workflow attempt");
}

export async function successfulRuns(api,workflow,sha,options={}){
 const params=new URLSearchParams({branch,head_sha:sha,status:"success",per_page:"20"});
 const {workflow_runs}=await api.get("/actions/workflows/"+workflow.id+"/runs?"+params);
 return workflow_runs.filter(run=>{
  try{checkRun(run,workflow,sha,options);return true;}catch{return false;}
 });
}
export async function namedJob(api,run,name,requiredSteps=[]){
 const result=await api.get("/actions/runs/"+run.id+"/attempts/"+run.run_attempt+"/jobs?per_page=100");
 const jobs=(result.jobs||[]).filter(job=>job.name===name);
 assert.equal(jobs.length,1,"job identity");
 const [job]=jobs;
 assert.ok(numericId(job.id)&&job.run_id===run.id&&job.run_attempt===run.run_attempt&&job.head_sha===run.head_sha
  &&job.status==="completed"&&job.conclusion==="success","job conclusion");
 const checks=requiredSteps.map(name=>job.steps?.filter(step=>step.name===name));
 assert.ok(checks.every(x=>x?.length===1&&x[0].status==="completed"&&x[0].conclusion==="success"),"required job steps");
 const start=Date.parse(job.started_at),end=Date.parse(job.completed_at);
 assert.ok(Number.isFinite(start)&&Number.isFinite(end)&&start>=Date.parse(run.run_started_at)&&end>=start,"job time");
 return job;
}

export function checkArtifact(artifact,run,job,name,{expectedBranch=branch}={}){
 assert.ok([branch,"qualification/eg060-production"].includes(expectedBranch),"unapproved evidence branch");
 assert.ok(numericId(artifact?.id)&&artifact.name===name&&artifact.expired===false
  &&numericId(artifact.size_in_bytes)&&artifact.size_in_bytes<=1024*1024
  &&/^sha256:[0-9a-f]{64}$/.test(artifact.digest),"artifact identity or digest");
 const ref=artifact.workflow_run;
 assert.ok(ref?.id===run.id&&ref.repository_id===repositoryId&&ref.head_repository_id===repositoryId
  &&ref.head_sha===run.head_sha&&ref.head_branch===expectedBranch,"artifact origin");
 const at=Date.parse(artifact.created_at);
 assert.ok(Number.isFinite(at)&&at>=Date.parse(job.started_at)&&at<=Date.parse(job.completed_at)+1000,"artifact time");
}

export async function artifactJSON(api,run,job,name,file,options={}){
 assert.ok(/^[a-z0-9-]+\.json$/.test(file),"invalid evidence filename");
 const result=await api.get("/actions/runs/"+run.id+"/artifacts?per_page=100&name="+encodeURIComponent(name));
 const artifacts=(result.artifacts||[]).filter(item=>item.name===name);
 assert.equal(artifacts.length,1,"artifact membership");
 const [artifact]=artifacts;
 checkArtifact(artifact,run,job,name,options);
 const response=await api.request("/actions/artifacts/"+artifact.id+"/zip",{redirect:"manual"});
 if(response.status!==302)throw Object.assign(Error("artifact redirect"),{http:response.status});
 const target=new URL(response.headers.get("location"));
 assert.ok(target.protocol==="https:"&&!target.username&&!target.password,"artifact redirect target");
 // The signed download does not receive the GitHub token.
 const download=await fetch(target,{redirect:"follow",signal:AbortSignal.timeout(30000)});
 if(!download.ok||!download.body)throw Object.assign(Error("artifact download"),{http:download.status});
 const chunks=[];let size=0;
 for await(const chunk of download.body){
  size+=chunk.length;assert.ok(size<=1024*1024,"artifact too large");chunks.push(chunk);
 }
 const bytes=Buffer.concat(chunks);
 assert.ok(bytes.length===artifact.size_in_bytes&&"sha256:"+digest(bytes)===artifact.digest,"artifact digest mismatch");
 const temp=await mkdtemp(join(tmpdir(),"eg-actions-proof-"));
 try{
  const path=join(temp,"proof.zip");
  await writeFile(path,bytes,{mode:0o600});
  const list=spawnSync("unzip",["-Z","-1",path],{encoding:"utf8",timeout:5000,maxBuffer:64*1024});
  assert.ok(list.status===0&&list.stdout.trim()===file,"unexpected artifact content");
  const data=spawnSync("unzip",["-p",path,file],{encoding:"utf8",timeout:5000,maxBuffer:256*1024});
  assert.equal(data.status,0,"artifact extraction");
  return {payload:JSON.parse(data.stdout),artifact_id:artifact.id,digest:artifact.digest};
 }finally{await rm(temp,{recursive:true,force:true});}
}

export async function sameFiles(api,previous,sha,files){
 for(const name of files){
  const p="/contents/"+name;
  const [a,b]=await Promise.all([api.get(p+"?ref="+previous),api.get(p+"?ref="+sha)]);
  assert.ok(isCommit(a.sha)&&a.sha===b.sha,"Preview backup path changed since qualification");
 }
}

export async function verifiedPreviewBackup(api,sha,runId,confirmFixture){
 assert.ok(numericId(runId),"missing qualified Preview backup run");
 const run=await api.get("/actions/runs/"+runId);
 checkRun(run,workflows.previewBackup,run.head_sha,{maxAge:Infinity});
 await sameFiles(api,run.head_sha,sha,["qualification/d1-snapshot.mjs","qualification/backup-evidence.mjs",
  "qualification/preview-backup.mjs",".github/workflows/preview-backup.yml","package-lock.json"]);
 const job=await namedJob(api,run,"roundtrip",["Run node qualification/preview-backup.mjs","Run actions/upload-artifact@v7"]);
 const evidence=await artifactJSON(api,run,job,"preview-d1-evidence","preview-d1-evidence.json");
 const p=evidence.payload;
 assert.ok(p?.sha===run.head_sha&&p.run===String(run.id)&&p.status==="PASS"&&p.checks?.integrity===true
  &&p.checks.source_typed_fixture===true&&p.checks.unsupported_real_rejected===true
  &&p.checks.typed_preserved===true&&p.export?.method==="d1_query_snapshot_and_typed_sql"
  &&isDigest(p.source_fingerprint)&&p.source_fingerprint===p.restore_fingerprint,"Preview exact backup evidence");
 await confirmFixture(p,run);
 return {run_id:run.id,job_id:job.id,artifact_id:evidence.artifact_id,digest:evidence.digest};
}
