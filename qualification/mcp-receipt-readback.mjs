import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {readExactSnapshot} from "./d1-snapshot.mjs";
const account=process.env.CLOUDFLARE_ACCOUNT_ID,token=process.env.CLOUDFLARE_API_TOKEN;
const sha="107b572c4daead9312ed86027d04205de421d880";
const key="eg-qualification-browser-0e7263d8-7e7b-4fa1-bc93-a701bce8386b-p";
const project=key.slice(0,-2),owner="336868992",preview="657131f8-b0f4-47f3-ab3d-91840843f2db";
const tools=["task_submit","task_status","task_cancel","whoami","checkpoint_get","checkpoint_put","project_create","project_get","project_update","project_history","project_resume","workflow_create","workflow_start","workflow_status","workflow_pause","workflow_resume","workflow_cancel","workflow_retry","workflow_dependencies_get","task_evidence_get","github_repository_status","github_commit_status","github_workflow_status","execution_audit","execution_finalize","system_health"];
const bools=["valid","schema","invalid","missing_required","unauthenticated","scope","failed","blocked_dependency"];
const flags=["owner_verified","pkce","state_validated","refresh","refresh_rotation_observed","invalid_refresh_rejected","all_tools_valid","project_revision_conflict","project_history_verified","project_isolation"];
assert.equal(process.env.GITHUB_REPOSITORY,"19wolfalone92/Execution-Guard");
assert.equal(process.env.GITHUB_REF,"refs/heads/diagnostics/eg-060-owner-receipt");
assert.equal(account,"04b45c9393f4e12159c6b8118ec54791");
assert.ok(token);
const d1Base="https://api.cloudflare.com/client/v4/accounts/"+account+"/d1/database/";
const path=d1Base+preview;
const upstream=async (url,body)=>{
 const res=await fetch(url,{redirect:"error",signal:AbortSignal.timeout(15000),
  headers:{Authorization:"Bearer "+token,...(body?{"Content-Type":"application/json"}:{})},
  ...(body?{method:"POST",body:JSON.stringify(body)}:{})});
 const j=await res.json();
 if(!res.ok||j.success!==true)throw Object.assign(Error("Cloudflare API"),{status:res.status});
 return j.result;
};
const fixtureSource="3e05216a-d805-4b0e-af41-f57df7d71430",fixtureRestore="b26f316a-a47c-4266-a553-a580fc6568a0";
const query=async(sql,params,id=preview)=>{
 assert.ok([preview,fixtureSource,fixtureRestore].includes(id));
 const result=await upstream(d1Base+id+"/query",{sql,params});
 assert.ok(result?.length===1&&result[0].success===true&&Array.isArray(result[0].results));
 return result[0].results;
};
const label=s=>typeof s==="string"&&/^[A-Za-z0-9_:-]{1,90}$/.test(s)?s:null;
const uuid=s=>typeof s==="string"&&/^[0-9a-f-]{36}$/.test(s)?s:null;
const exact=await upstream(path);
assert.ok((exact.uuid||exact.id)===preview&&exact.name==="execution-guard-preview-db");
const live=await fetch("https://audit-oauth-e2e-20261125-execution-guard.19wolf-alone92.workers.dev/qualification/version",{redirect:"error",signal:AbortSignal.timeout(15000)});
assert.ok(live.ok);
const v=await live.json();
const rows=await query("SELECT value,revision,updated_at FROM eg_checkpoints WHERE owner=? AND project=?",[owner,key]);
if(rows.length!==1){out.workflows=await query("SELECT id,state,error_code FROM eg_workflows WHERE owner=? AND project=? ORDER BY created_at",[owner,project]);
out.steps=await query("SELECT step_key,state,attempts,error_code FROM eg_workflow_steps WHERE owner=? AND project=? ORDER BY step_key",[owner,project]);
out.approved_sha_in_github_variables=process.env.EG_RELEASE_DATA_DOMAIN_APPROVED_SHA===sha;
out.github_read_token_configured=Boolean(process.env.EG_PREVIEW_GITHUB_READ_TOKEN_SET==="true");
const tick=process.env.EG_PREVIEW_TICK_SECRET;
if(tick){
 const r=await fetch("https://audit-oauth-e2e-20261125-execution-guard.19wolf-alone92.workers.dev/qualification/tick?diagnostic=github",{method:"POST",redirect:"error",headers:{Authorization:"Bearer "+tick},signal:AbortSignal.timeout(15000)});
 const j=await r.json().catch(()=>null);
 out.github_diagnostic={http:r.status,fixture_credential:j?.credential_configured===true,verified:j?.verified===true,error:label(j?.error),upstream_http:Number.isSafeInteger(j?.trace?.http)?j.trace.http:null,rate_limit_exhausted:j?.trace?.rate_limit_exhausted===true};
}
console.log("EG_OWNER_RECEIPT "+JSON.stringify({receipt:key,status:"NOT_FOUND",live_sha:v.sha,d1:preview}));process.exit(1);}
const raw=rows[0].value,p=JSON.parse(raw);
assert.ok(p.project===project&&p.proof_project===key&&p.environment==="preview");
const out={receipt:key,sha:p.sha,version_id:uuid(p.version_id),checked_at:p.checked_at,revision:rows[0].revision,persisted_at:rows[0].updated_at,
 digest:createHash("sha256").update(raw).digest("hex"),live:{sha:v.sha,version_id:uuid(v.version_id)},
 d1:preview,exact_sha:p.sha===sha&&v.sha===sha&&v.version_id===p.version_id,d1_identity_verified:true,
 state:label(p.state),failure_stage:label(p.failure_stage),flags:Object.fromEntries(flags.map(k=>[k,p[k]===true])),
 read_only:{owner_verified:p.read_only?.owner_verified===true,authorization_code_rejected:p.read_only?.authorization_code_rejected===true,
 replay_revoked_grant:p.read_only?.replay_revoked_grant===true,scope_denials:Object.fromEntries(tools.filter(t=>typeof p.read_only?.scope_denials?.[t]==="boolean").map(t=>[t,p.read_only.scope_denials[t]]))},
 groups:Object.fromEntries(Object.entries(p.group_failures||{}).filter(([k])=>label(k)).map(([k,z])=>[k,label(z)])),
 tools:Object.fromEntries(tools.map(t=>[t,Object.fromEntries(bools.map(b=>[b,typeof p.tools?.[t]?.[b]==="boolean"?p.tools[t][b]:null]))]))};
const prefix="eg-q-mcp-"+"0e7263d8-7e7b-4fa1-bc93-a701bce8386b"+"-";
const events=await query("SELECT project,value FROM eg_checkpoints WHERE owner=? AND project GLOB ? ORDER BY project LIMIT 100",[owner,prefix+"*"]);
out.call_evidence={records:0,by_outcome:{},failed_by_reason:{}};
for(const event of events){
 const x=JSON.parse(event.value);
 if(x.project!==project||!tools.includes(x.tool)||!Array.isArray(x.tests))continue;
 for(const test of x.tests){
  if(test.sha!==sha||test.environment!=="preview")continue;
  const k=(test.verified===true?"verified:":"failed:")+label(test.category);
  out.call_evidence.records++;
  if(test.verified!==true){
   const reason=label(test.actual)||label(test.reason)||"unspecified";
   out.call_evidence.failed_by_reason[x.tool+":"+reason]=(out.call_evidence.failed_by_reason[x.tool+":"+reason]||0)+1;
  }
  out.call_evidence.by_outcome[k]=(out.call_evidence.by_outcome[k]||0)+1;
 }
}
out.workflows=await query("SELECT id,state,error_code FROM eg_workflows WHERE owner=? AND project=? ORDER BY created_at",[owner,project]);
out.steps=await query("SELECT step_key,state,attempts,error_code FROM eg_workflow_steps WHERE owner=? AND project=? ORDER BY step_key",[owner,project]);
out.approved_sha_in_github_variables=process.env.EG_RELEASE_DATA_DOMAIN_APPROVED_SHA===sha;
out.github_read_token_configured=Boolean(process.env.EG_PREVIEW_GITHUB_READ_TOKEN_SET==="true");
const tick=process.env.EG_PREVIEW_TICK_SECRET;
if(tick){
 const r=await fetch("https://audit-oauth-e2e-20261125-execution-guard.19wolf-alone92.workers.dev/qualification/tick?diagnostic=github",{method:"POST",redirect:"error",headers:{Authorization:"Bearer "+tick},signal:AbortSignal.timeout(15000)});
 const j=await r.json().catch(()=>null);
 out.github_diagnostic={http:r.status,fixture_credential:j?.credential_configured===true,verified:j?.verified===true,error:label(j?.error),upstream_http:Number.isSafeInteger(j?.trace?.http)?j.trace.http:null,rate_limit_exhausted:j?.trace?.rate_limit_exhausted===true};
}
const recent=await query("SELECT project,value,revision FROM eg_checkpoints WHERE owner=? AND project GLOB 'eg-qualification-browser-*-p' ORDER BY updated_at DESC LIMIT 12",[owner]);
out.current_owner_runs=recent.flatMap(r=>{
 const q=JSON.parse(r.value);
 if(q.sha!==sha||q.version_id!==v.version_id||q.proof_project!==r.project||q.environment!=="preview")return [];
 const outcomes=tools.map(name=>[name,q.tools?.[name]?.valid===true,q.tools?.[name]?.unauthenticated===true]);
 return [{receipt:r.project,state:label(q.state),revision:r.revision,checked_at:q.checked_at,workflow_id:uuid(q.workflow_id),
  owner_verified:q.owner_verified===true,pkce:q.pkce===true,state_validated:q.state_validated===true,refresh:q.refresh===true,rotation:q.refresh_rotation_observed===true,
  all_26_verified:q.all_tools_valid===true&&outcomes.every(x=>x[1]&&x[2]),positive:outcomes.filter(x=>x[1]).length,
  rejected_without_auth:outcomes.filter(x=>x[2]).length,failed_tools:outcomes.filter(x=>!x[1]).map(x=>x[0])}];
});
const oldWorkflow="a54b686d-1870-4c7c-90b7-c3e18f17598f";
const stableHost="https://audit-oauth-e2e-20261125-execution-guard.19wolf-alone92.workers.dev";
const workflowState=()=>query("SELECT state FROM eg_workflows WHERE id=? AND owner=? AND project=?",[oldWorkflow,owner,project]);
if(tick&&out.github_diagnostic?.verified&&out.github_diagnostic.fixture_credential&&v.sha===sha&&p.workflow_id===oldWorkflow){
 const [before]=await workflowState();
 out.original_dag={id:oldWorkflow,before:label(before?.state),ticks:0};
 for(let i=0;i<10;i++){
  const [current]=await workflowState();
  if(!["QUEUED","RETRYING","RUNNING","BLOCKED"].includes(current?.state))break;
  const other=await query(`SELECT
   (SELECT COUNT(*) FROM eg_workflows WHERE owner=? AND project<>? AND state IN ('QUEUED','RUNNING','RETRYING','BLOCKED')) AS workflows,
   (SELECT COUNT(*) FROM eg_tasks WHERE owner=? AND project<>? AND state IN ('queued','running')) AS tasks`,[owner,project,owner,project]);
  if(other.length!==1||other[0].workflows!==0||other[0].tasks!==0){
   out.original_dag.waiting_reason="other_preview_work";
   break;
  }
  const r=await fetch(stableHost+"/qualification/tick",{method:"POST",redirect:"error",headers:{Authorization:"Bearer "+tick},signal:AbortSignal.timeout(35000)});
  const j=await r.json().catch(()=>null);
  assert.ok(r.ok&&j?.status==="tick_completed"&&j.environment==="preview");
  out.original_dag.ticks++;
  const ready=await query("SELECT COUNT(*) AS n FROM eg_workflow_steps WHERE workflow_id=? AND owner=? AND project=? AND state='RETRYING' AND available_at>?",[oldWorkflow,owner,project,Date.now()]);
  if(ready[0]?.n){out.original_dag.waiting_reason="retry_window";break;}
 }
 const [after]=await workflowState();
 out.original_dag.after=label(after?.state);
 const steps=await query("SELECT step_key,state,attempts,error_code,result,evidence FROM eg_workflow_steps WHERE workflow_id=? AND owner=? AND project=? ORDER BY step_key",[oldWorkflow,owner,project]);
 out.original_dag.steps=steps.map(s=>{
  const result=JSON.parse(s.result||"null"),evidence=JSON.parse(s.evidence||"null");
  return {key:s.step_key,state:s.state,attempts:s.attempts,error:label(s.error_code),verified:s.state==="SUCCEEDED"&&result?.verified===true&&evidence?.verified===true&&createHash("sha256").update(s.result).digest("hex")===evidence.result_sha256};
 });
 out.original_dag.verified=after?.state==="SUCCEEDED"&&out.original_dag.steps.length===7&&out.original_dag.steps.every(x=>x.verified);
}
const archiveFingerprint="bbdd7e30c863d7588d563d5137690ba391b2c659504d4aa495f12babd1a1f990";
try{
 const expected=[[fixtureSource,"execution-guard-qual-46184009584-source"],[fixtureRestore,"execution-guard-qual-46184260434-restore"]];
 const snapshots=[];
 for(const [id,name] of expected){
  const me=await upstream(d1Base+id);
  assert.ok((me.uuid||me.id)===id&&me.name===name);
  snapshots.push((await readExactSnapshot(sql=>query(sql,[],id))).sha256);
 }
 const quick=await query("PRAGMA quick_check",[],fixtureRestore);
 const keys=await query("PRAGMA foreign_key_check",[],fixtureRestore);
 out.archived_fixture={source:fixtureSource,restore:fixtureRestore,archived_sha256:archiveFingerprint,
  source_sha256:snapshots[0],restore_sha256:snapshots[1],
  verifies:snapshots.every(h=>h===archiveFingerprint)&&quick[0]?.quick_check==="ok"&&keys.length===0};
}catch(e){out.archived_fixture={verifies:false,error:label(e.name),http:e.status??null};}
console.log("EG_OWNER_RECEIPT "+JSON.stringify(out));
