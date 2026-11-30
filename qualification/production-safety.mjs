import assert from "node:assert/strict";
import {writeFile} from "node:fs/promises";
import {cf,query,sourceId,deployment,dataDomain,snapshotSummary} from "./production-backup.mjs";
import {readExactSnapshot} from "./d1-snapshot.mjs";
const host="https://execution-guard.19wolf-alone92.workers.dev";
const names="task_submit task_status task_cancel whoami checkpoint_get checkpoint_put project_create project_get project_update project_history project_resume workflow_create workflow_start workflow_status workflow_pause workflow_resume workflow_cancel workflow_retry workflow_dependencies_get task_evidence_get github_repository_status github_commit_status github_workflow_status execution_audit execution_finalize system_health".split(" ");
const out={status:"PARTIAL",checked_at:new Date().toISOString(),scope:"Unauthenticated production boundaries and exact current data-domain observation; no bearer tokens"};
const request=(path,options={})=>fetch(host+path,{...options,redirect:"error",signal:AbortSignal.timeout(20000)});
try{
 assert.equal(process.env.GITHUB_REPOSITORY,"19wolfalone92/Execution-Guard");
 assert.equal(process.env.GITHUB_REF,"refs/heads/qualification/eg060-production");
 const before=await deployment();
 assert.equal(before[0].versions[0].id,"d22e328d-1dea-41e2-ae6b-bb1f9f671ece");
 out.unauthenticated={};
 for(const name of names){
  const r=await request("/mcp-private",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({jsonrpc:"2.0",id:1,method:"tools/call",params:{name,arguments:{}}})});
  out.unauthenticated[name]=r.status;assert.equal(r.status,401,"unauthenticated tool boundary");
 }
 out.preview_routes={};
 for(const path of ["/qualification/oauth","/qualification/version","/qualification/tick"]){
  const r=await request(path,{method:path.endsWith("tick")?"POST":"GET"});out.preview_routes[path]=r.status;assert.equal(r.status,404,"Preview route exposed");
 }
 for(const sql of ["PRAGMA quick_check","PRAGMA foreign_key_check"]){
  const rows=await query(sourceId,sql);
  assert.ok(sql.includes("foreign")?rows.length===0:rows.length===1&&Object.values(rows[0])[0]==="ok","database integrity");
 }
 out.database_integrity={quick_check:"ok",foreign_key_violations:0,scope:"Supported remote D1 checks; full local integrity_check was also performed on the release export"};
 const snapshot=await readExactSnapshot(sql=>query(sourceId,sql));
 out.domain=dataDomain(snapshot);out.snapshot=snapshotSummary(snapshot);
 out.domain_scope="Every observed user table and column; unsupported storage classes fail closed. Observation is after authorized qualification writes, not the release backup snapshot.";
 const health=await request("/health");const h=await health.json();
 assert.ok(health.ok&&h.version==="0.6.0"&&h.database==="online"&&h.persistence_probe==="verified");
 const after=await deployment();assert.deepEqual(after,before);out.deployment=after;
 out.health=true;out.status="PASS";
}catch(e){out.api_error={http:e.http??null,codes:e.codes??null};out.failure=e.code==="ERR_ASSERTION"?String(e.message).split("\n")[0].slice(0,100):e.name;process.exitCode=1;}
finally{await writeFile("production-safety.json",JSON.stringify(out));console.log("EG_PRODUCTION_SAFETY "+JSON.stringify(out));}
