import assert from "node:assert/strict";
import {writeFile} from "node:fs/promises";
import {createHash} from "node:crypto";
import {cf,query,sourceId,deployment} from "./production-backup.mjs";
import {projectCreate,projectGet,projectUpdate,projectHistory,projectResume,workflowCreate,workflowStart,workflowStatus,executionFinalize,executionAudit} from "../orchestrator.mjs";

const owner="336868992",project="eg-qualification-prod-20261130";
const sha="750471047faae58a8874de7915d7bc11819165de";
const out={sha,project,status:"PARTIAL",entrypoint:"Owner-authorized administrative D1 API, existing application functions",executor:"Production Cron, no manual scheduler invocation",checked_at:new Date().toISOString()};
const manage=process.env.CLOUDFLARE_MANAGEMENT_TOKEN;
let stage="production_identity";
const statement=(sql,params=[])=>({
 sql,params,bind(...values){return statement(sql,values)},
 async all(){const r=await cf("/d1/database/"+sourceId+"/query",manage,"POST",{sql,params});assert.ok(r.ok&&r.result?.[0]?.success,"D1 REST statement status="+r.http+" errors="+JSON.stringify(r.errors));return {results:r.result[0].results};},
 async first(){return (await this.all()).results[0]??null;},
 async run(){const r=await cf("/d1/database/"+sourceId+"/query",manage,"POST",{sql,params});assert.ok(r.ok&&r.result?.[0]?.success,"D1 REST statement status="+r.http+" errors="+JSON.stringify(r.errors));return r.result[0];}
});
// REST accepts multi-statement SQL, not the Workers Binding batch array.
// Encode every parameter as a typed literal; never log SQL or values.
const literal=value=>{
 if(value===null)return "NULL";
 if(typeof value==="string")return "CAST(X'"+Buffer.from(value,"utf8").toString("hex")+"' AS TEXT)";
 assert.ok(typeof value==="number"&&Number.isSafeInteger(value));
 return String(value);
};
const db={prepare:sql=>statement(sql),async batch(items){
 const sql=items.map(item=>{let i=0;const text=item.sql.replace(/\?/g,()=>literal(item.params[i++]));assert.equal(i,item.params.length);return text;}).join("; ");
 const r=await cf("/d1/database/"+sourceId+"/query",manage,"POST",{sql});
 assert.ok(r.ok&&r.result?.length===items.length&&r.result.every(x=>x.success),"D1 REST batch status="+r.http+" errors="+JSON.stringify(r.errors)+" length="+r.result?.length);
 return r.result;
}};
try{
 assert.equal(process.env.GITHUB_REPOSITORY,"19wolfalone92/Execution-Guard");
 assert.equal(process.env.GITHUB_REF,"refs/heads/qualification/eg060-production");
 assert.ok(manage);
 const health=await fetch("https://execution-guard.19wolf-alone92.workers.dev/health",{redirect:"error",signal:AbortSignal.timeout(20000)});
 const h=await health.json();
 assert.ok(health.ok&&h.version==="0.6.0"&&h.database==="online"&&h.persistence_probe==="verified","production smoke");
 out.deployment=await deployment();
 stage="project_memory";
 let initial=await projectGet(db,owner,{project});
 if(!initial.found)out.project_create=await projectCreate(db,owner,{project,record:{goal:"Production 0.6.0 scheduler qualification",repository:{owner:"19wolfalone92",repo:"Execution-Guard"},commit:sha,stage:"created"}});
 initial=await projectGet(db,owner,{project});
 assert.ok(initial.found,"project readback; create="+JSON.stringify(out.project_create));
 const updated=await projectUpdate(db,owner,{project,expected_revision:initial.revision,patch:{stage:"cron-qualification"}});
 assert.equal(updated.revision,initial.revision+1);
 const conflict=await projectUpdate(db,owner,{project,expected_revision:initial.revision,patch:{stage:"stale"}});
 assert.equal(conflict.error,"revision_conflict");
 const history=await projectHistory(db,owner,{project,limit:10});
 assert.ok(history.history.length>=2);
 const resume=await projectResume(db,owner,{project});
 assert.equal(resume.resume_ready,true);
 out.memory={revision:updated.revision,history:history.history.length,optimistic_locking:true,resume:true};
 stage="create_dag";
 const definition={project,name:"Production release proof",idempotency_key:"prod06020261130",steps:[
  {key:"health",operation:"health_probe",input:{}},
  {key:"repo",operation:"github_repository_status",input:{owner:"19wolfalone92",repo:"Execution-Guard"}},
  {key:"head",operation:"github_branch_head",input:{owner:"19wolfalone92",repo:"Execution-Guard",branch:"audit/oauth-e2e-20261125"},depends_on:["repo"]},
  {key:"ci",operation:"github_actions_for_branch",input:{branch_step:"head"},depends_on:["head"]},
  {key:"collect",operation:"qualification_collect",depends_on:["health","repo","head","ci"]},
  {key:"verify",operation:"qualification_verify",depends_on:["collect"]},
  {key:"save",operation:"qualification_checkpoint",depends_on:["verify"]}
 ]};
 const workflow=await workflowCreate(db,owner,definition);
 assert.ok(workflow.workflow_id);
 out.workflow_id=workflow.workflow_id;
 const duplicate=await workflowCreate(db,owner,definition);
 assert.ok(duplicate.deduplicated===true&&duplicate.workflow_id===workflow.workflow_id);
 const current=await workflowStatus(db,owner,{project,workflow_id:workflow.workflow_id});
 if(current.workflow.state==="CREATED")await workflowStart(db,owner,{project,workflow_id:workflow.workflow_id});
 out.idempotency=true;
 stage="wait_for_production_cron";
 console.log("EG_PRODUCTION_DAG_CREATED "+JSON.stringify({project,workflow_id:out.workflow_id}));
 let status;
 for(let i=0;i<90;i++){
  status=await workflowStatus(db,owner,{project,workflow_id:out.workflow_id});
  if(["SUCCEEDED","FAILED","CANCELLED","NEEDS_APPROVAL"].includes(status.workflow.state))break;
  await new Promise(resolve=>setTimeout(resolve,10000));
 }
 out.workflow_state=status.workflow.state;
 out.steps=status.steps.map(s=>({key:s.key,state:s.state,attempts:s.attempts,
  evidence_verified:s.evidence?.verified===true,
  digest_matches:s.result&&createHash("sha256").update(JSON.stringify(s.result)).digest("hex")===s.evidence?.result_sha256}));
 assert.equal(status.workflow.state,"SUCCEEDED","production Cron DAG");
 const final=await executionFinalize(db,owner,{project,workflow_id:out.workflow_id});
 assert.ok(final.verified&&final.verified_steps===7);
 out.finalization=final;
 const save=status.steps.find(s=>s.key==="save");
 const cp=await query(sourceId,"SELECT revision,value FROM eg_checkpoints WHERE owner='"+owner+"' AND project='eg-qualification-"+out.workflow_id+"'");
 assert.ok(cp.length===1&&cp[0].revision===1&&JSON.parse(cp[0].value).sha256===save.result.sha256);
 out.persisted_checkpoint=true;
 const audit=await executionAudit(db,owner,{project,limit:100});
 assert.ok(audit.events.length>0);
 out.audit_events=audit.events.length;
 out.cron="PASS";
 out.status="PASS";
}catch(e){
 out.stage=stage;out.failure=e.code==="ERR_ASSERTION"?String(e.message).split("\n")[0].slice(0,100):e.name;
 process.exitCode=1;
}finally{
 await writeFile("production-acceptance.json",JSON.stringify(out));
 console.log("EG_PRODUCTION_ACCEPTANCE "+JSON.stringify(out));
}
