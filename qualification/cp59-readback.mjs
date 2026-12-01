import assert from "node:assert/strict";
import {writeFile} from "node:fs/promises";
import {createHash} from "node:crypto";
import {cf,sourceId,deployment} from "./production-backup.mjs";
import {projectGet,projectHistory,workflowStatus,executionAudit,executionFinalize} from "../orchestrator.mjs";

const owner="336868992",project="eg-qualification-cp58-20261201";
const dag="ecc5cbc2-21b4-4be4-8ec4-9296c4036842";
const main="750471047faae58a8874de7915d7bc11819165de",version="d22e328d-1dea-41e2-ae6b-bb1f9f671ece";
const hash=value=>createHash("sha256").update(JSON.stringify(value)).digest("hex");
const out={status:"BLOCKED",scope:"Independent read-only CF corroboration of changed cross-chat records; ordinary ChatGPT session identity is owner-attested, not a platform-signed transcript",project,workflow_id:dag,main,qualification_sha:process.env.GITHUB_SHA,repository:process.env.GITHUB_REPOSITORY,run:process.env.GITHUB_RUN_ID,checked_at:new Date().toISOString()};
const statement=(sql,params=[])=>({bind(...p){return statement(sql,p)},async all(){
 assert.match(sql,/^\s*SELECT\b/i,"only SELECT reaches D1");
 const r=await cf("/d1/database/"+sourceId+"/query",undefined,"POST",{sql,params});
 assert.ok(r.ok&&r.result?.[0]?.success,"read-only D1 query failed");return {results:r.result[0].results};
},async first(){return (await this.all()).results[0]??null;},async run(){
 assert.ok(sql.startsWith("CREATE TABLE IF NOT EXISTS")||sql.startsWith("CREATE INDEX IF NOT EXISTS"),"unexpected write");
 // Existing schema helpers are suppressed, never sent to Cloudflare.
 return {success:true};
}});
const db={prepare:sql=>statement(sql)};
try{
 assert.equal(process.env.GITHUB_REPOSITORY,"19wolfalone92/Execution-Guard");
 assert.equal(process.env.GITHUB_REF,"refs/heads/qualification/eg060-production");
 assert.equal(process.env.CLOUDFLARE_ACCOUNT_ID,"04b45c9393f4e12159c6b8118ec54791");
 const before=await deployment();assert.equal(before[0].id,"db1cdae7-dd75-41a8-900b-37bc909a6f6b");
 assert.deepEqual(before[0].versions,[{id:version,percentage:100}]);
 const meta=await cf("/workers/scripts/execution-guard/versions/"+version);
 assert.ok(meta.ok&&(meta.result.annotations?.["workers/tag"]||meta.result.metadata?.annotations?.["workers/tag"])===main,"Worker main tag");
 const settings=await cf("/workers/scripts/execution-guard/settings");
 assert.ok(settings.ok&&settings.result.bindings.some(b=>b.name==="DB"&&(b.id||b.database_id)===sourceId),"production source binding");
 const receipt=await db.prepare("SELECT revision,value,updated_at FROM eg_checkpoints WHERE owner=? AND project=?").bind(owner,"eg-qualification-cp58-chat2").first();
 assert.equal(receipt.revision,1);const r=JSON.parse(receipt.value);
 assert.equal(r.source_project,project);assert.equal(r.workflow_id,dag);assert.equal(r.recreated,false);
 assert.equal(r.source_project_revision,3);assert.deepEqual(r.source_history_revisions,[3,2,1]);
 assert.equal(r.registered_tools,26);assert.deepEqual(r.owner_scopes,["eg:read","eg:write"]);
 out.receipt={...receipt,value:r,value_sha256:createHash("sha256").update(receipt.value).digest("hex")};
 const memory=await projectGet(db,owner,{project}),history=await projectHistory(db,owner,{project,limit:10});
 assert.ok(memory.found&&memory.record.commit===main&&memory.record.rules.includes("FEATURE FREEZE")&&memory.record.rules.includes("FAIL CLOSED"));
 assert.ok([1,2,3].every(rev=>history.history.some(x=>x.revision===rev)));
 out.memory={revision:memory.revision,goal:memory.record.goal,rules:memory.record.rules,history_revisions:history.history.map(x=>x.revision)};
 const w=await workflowStatus(db,owner,{project,workflow_id:dag});assert.equal(w.workflow.state,"SUCCEEDED");assert.equal(w.steps.length,7);
 assert.ok(w.steps.every(s=>s.state==="SUCCEEDED"&&s.attempts===1&&s.evidence.verified&&hash(s.result)===s.evidence.result_sha256));
 assert.deepEqual(w.steps.map(s=>s.key).sort(),["ci","collect","head","health","repo","save","verify"]);
 assert.equal(r.preserved_steps.length,4);
 for(const p of r.preserved_steps){const s=w.steps.find(s=>s.key===p.key);assert.equal(s.attempts,p.attempts);assert.equal(s.evidence.result_sha256,p.sha256);assert.ok(s.updated_at<r.resumed_at);}
 for(const key of ["collect","verify","save"])assert.ok(w.steps.find(s=>s.key===key).updated_at>r.resumed_at);
 out.dag=w;out.finalization=await executionFinalize(db,owner,{project,workflow_id:dag});assert.ok(out.finalization.verified&&out.finalization.verified_steps===7);
 const saved=await db.prepare("SELECT revision,value,updated_at FROM eg_checkpoints WHERE owner=? AND project=?").bind(owner,"eg-qualification-"+dag).first();
 assert.equal(saved.revision,1);const v=JSON.parse(saved.value);assert.equal(hash(v.snapshot),v.sha256);assert.equal(v.snapshot.workflow_id,dag);
 assert.deepEqual(w.steps.find(s=>s.key==="collect").result.snapshot,v.snapshot);
 assert.ok(["collect","verify","save"].every(key=>w.steps.find(s=>s.key===key).result.sha256===v.sha256));
 out.saved={revision:saved.revision,value:v,value_sha256:createHash("sha256").update(saved.value).digest("hex"),updated_at:saved.updated_at};
 const audit=await executionAudit(db,owner,{project,limit:100});out.audit=audit.events.filter(x=>x.workflow_id===dag);
 assert.equal(out.audit.filter(x=>x.event==="workflow_created").length,1);assert.equal(out.audit.filter(x=>x.event==="workflow_started").length,1);
 const resumes=out.audit.filter(x=>x.event==="workflow_resumed");assert.equal(resumes.length,1);assert.equal(resumes[0].created_at,r.resumed_at);
 const unique=await db.prepare("SELECT COUNT(*) AS n FROM eg_workflows WHERE owner=? AND project=? AND idempotency_key=?").bind(owner,project,"cp58-production-dag-20261201").first();assert.equal(unique.n,1);out.idempotency={unique_workflow_count:unique.n};
 const after=await deployment();assert.deepEqual(after,before);out.deployment=after;
 out.status="PASS_CROSS_CHAT_READBACK";out.full_acceptance="PARTIAL";
}catch(e){out.reason=e.code==="ERR_ASSERTION"?String(e.message).split("\n")[0].slice(0,100):e.name;process.exitCode=1;}
await writeFile("cp59-independent-readback.json",JSON.stringify(out));
console.log("EG_CP59_READBACK "+JSON.stringify(out));
