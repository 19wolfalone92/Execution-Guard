import assert from "node:assert/strict";
import {writeFile} from "node:fs/promises";
import {createHash} from "node:crypto";
import {cf,sourceId,deployment} from "./production-backup.mjs";
import {projectGet,projectHistory,workflowStatus,executionAudit,executionFinalize} from "../orchestrator.mjs";
const project="eg-qualification-cp58-20261201",owner="336868992";
const main="750471047faae58a8874de7915d7bc11819165de",version="d22e328d-1dea-41e2-ae6b-bb1f9f671ece";
const dag="ecc5cbc2-21b4-4be4-8ec4-9296c4036842",control="ae79a871-3e84-4a59-a63b-8191ab434f1c";
const out={status:"PARTIAL",scope:"Independent read-only Cloudflare corroboration of real MCP test records, not an OAuth transport capture",project,main,qualification_sha:process.env.GITHUB_SHA,run:process.env.GITHUB_RUN_ID,checked_at:new Date().toISOString()};
const hash=value=>createHash("sha256").update(JSON.stringify(value)).digest("hex");
const statement=(sql,params=[])=>({bind(...p){return statement(sql,p)},async all(){
 const r=await cf("/d1/database/"+sourceId+"/query",undefined,"POST",{sql,params});
 assert.ok(r.ok&&r.result?.[0]?.success,"read-only D1 query failed");return {results:r.result[0].results};
},async first(){return (await this.all()).results[0]??null;},async run(){
 assert.ok(sql.startsWith("CREATE TABLE IF NOT EXISTS")||sql.startsWith("CREATE INDEX IF NOT EXISTS"),"unexpected write");
 // Schema is already present. Do not issue even idempotent DDL in this reader.
 return {success:true};
}});
const db={prepare:sql=>statement(sql)};
try{
 assert.equal(process.env.GITHUB_REPOSITORY,"19wolfalone92/Execution-Guard");
 assert.equal(process.env.GITHUB_REF,"refs/heads/qualification/eg060-production");
 const current=await deployment();assert.equal(current[0].versions[0].id,version);assert.equal(current[0].versions[0].percentage,100);
 const meta=await cf("/workers/scripts/execution-guard/versions/"+version);
 assert.ok(meta.ok&&(meta.result.annotations?.["workers/tag"]||meta.result.metadata?.annotations?.["workers/tag"])===main,"Worker main SHA tag");
 const settings=await cf("/workers/scripts/execution-guard/settings");
 assert.ok(settings.ok&&settings.result.bindings.some(b=>b.name==="DB"&&(b.id||b.database_id)===sourceId),"production source binding");
 assert.ok(settings.result.bindings.some(b=>b.name==="OAUTH_KV"&&(b.namespace_id||b.id)==="d3767e65d3924038abb362c607a4dcf3"),"production OAuth binding");
 const memory=await projectGet(db,owner,{project}),history=await projectHistory(db,owner,{project,limit:10});
 assert.ok(memory.found&&memory.record.commit===main&&memory.record.rules.includes("FEATURE FREEZE")&&memory.record.rules.includes("FAIL CLOSED"));
 assert.ok(history.history.length>=2&&history.history.some(x=>x.revision===1));
 out.memory={revision:memory.revision,goal:memory.record.goal,rules:memory.record.rules,history_revisions:history.history.map(x=>x.revision)};
 const w=await workflowStatus(db,owner,{project,workflow_id:dag});
 assert.ok(w.found&&["PAUSED","QUEUED","RUNNING","SUCCEEDED"].includes(w.workflow.state));
 out.dag={...w.workflow,steps:w.steps.map(s=>({key:s.key,state:s.state,attempts:s.attempts,evidence:s.evidence,digest_matches:s.result?hash(s.result)===s.evidence?.result_sha256:null}))};
 assert.ok(out.dag.steps.filter(s=>s.state==="SUCCEEDED").every(s=>s.digest_matches&&s.evidence.verified));
 out.dag.finalization=await executionFinalize(db,owner,{project,workflow_id:dag});
 const c=await workflowStatus(db,owner,{project,workflow_id:control});assert.equal(c.workflow.state,"CANCELLED");
 assert.equal(c.steps[0].attempts,1);out.control={workflow_id:control,state:c.workflow.state,attempts:c.steps[0].attempts};
 const audit=await executionAudit(db,owner,{project,limit:100});
 assert.ok(["project_created","project_updated","workflow_paused","workflow_resumed","workflow_retry_approved","workflow_cancelled"].every(event=>audit.events.some(x=>x.event===event)),"audit corroboration");
 out.audit=audit.events;
 const dedupe=await db.prepare("SELECT COUNT(*) AS n FROM eg_workflows WHERE owner=? AND project=? AND idempotency_key=?").bind(owner,project,"cp58-production-dag-20261201").first();assert.equal(dedupe.n,1);
 out.idempotency={unique_workflow_count:dedupe.n};
 const cp=await db.prepare("SELECT revision,value FROM eg_checkpoints WHERE owner=? AND project=?").bind(owner,project).first();
 assert.equal(cp.revision,2);out.checkpoint={revision:cp.revision,sha256:createHash("sha256").update(cp.value).digest("hex")};
 const legacy=await db.prepare("SELECT state,attempts FROM eg_tasks WHERE owner=? AND project=? AND id=?").bind(owner,project,"6209f4c7-780c-4093-a04a-7596fe96c928").first();
 assert.equal(legacy.state,"cancelled");assert.equal(legacy.attempts,0);out.legacy_cancel=legacy;
 out.previous_dag=await executionFinalize(db,owner,{project:"eg-qualification-prod-20261130",workflow_id:"3d6ba142-f7ea-4784-8c6c-ea5b399154c9"});assert.ok(out.previous_dag.verified&&out.previous_dag.verified_steps===7);
 const after=await deployment();assert.deepEqual(after,current);out.deployment=after;
 out.status="PASS_READBACK";out.full_acceptance="PARTIAL";
}catch(e){out.status="BLOCKED";out.reason=e.code==="ERR_ASSERTION"?String(e.message).split("\n")[0].slice(0,100):e.name;process.exitCode=1;}
await writeFile("cp58-independent-readback.json",JSON.stringify(out));
console.log("EG_CP58_READBACK "+JSON.stringify(out));
