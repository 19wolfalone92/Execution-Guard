import { OUTPUT_SCHEMAS, structuredResult } from "./administrative-output.mjs";
import {protectedProject,pilotResultProject,fencedCall} from "./fenced-checkpoint.mjs";
import {readProtectedGitHead,pilotMachinePreflight} from "./cloud-machine-pilot.mjs";
import {pilotControlConfig,pilotSubmit,pilotStatus,pilotCancel,pilotTick} from "./pilot-control.mjs";
import { githubReadFetcher } from "./github-read.mjs";
import { administrativeTools, canonicalAdminName, handleAdministrative } from "./administrative.mjs";
import { isOwner, READ, WRITE, authHost, PREVIEW_HOST, previewStorageReady } from "./security.mjs";
import { taskSubmit, taskStatus, taskCancel } from "./tasks.mjs";
import {
  projectCreate, projectGet, projectUpdate, projectHistory, projectResume,
  workflowCreate, workflowStart, workflowStatus, workflowPause, workflowResume,
  workflowCancel, workflowRetry, workflowDependenciesGet, taskEvidenceGet,
  executionAudit, executionFinalize, systemHealth, runWorkflowBatch,
  githubRepositoryStatus, githubCommitStatus, githubWorkflowStatus
} from "./orchestrator.mjs";

const projectPattern = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const workflowId = {type:"string",pattern:"^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$"};
const ddl = "CREATE TABLE IF NOT EXISTS eg_checkpoints (owner TEXT NOT NULL, project TEXT NOT NULL, revision INTEGER NOT NULL CHECK(revision > 0), value TEXT NOT NULL, updated_at TEXT NOT NULL, PRIMARY KEY(owner, project))";
const recordSchema = {type:"object",properties:{
  goal:{type:"string",maxLength:2000},rules:{type:"array",maxItems:50,items:{type:"string",maxLength:1000}},
  repository:{type:"object",properties:{owner:{type:"string",maxLength:100},repo:{type:"string",maxLength:100}},additionalProperties:false},
  branch:{type:"string",maxLength:255},commit:{type:"string",maxLength:64},pull_request:{type:"integer",minimum:1},
  stage:{type:"string",maxLength:200},completed:{type:"array",maxItems:100,items:{type:"string",maxLength:500}},
  pending:{type:"array",maxItems:100,items:{type:"string",maxLength:500}},errors:{type:"array",maxItems:100,items:{type:"string",maxLength:1000}},
  tests:{type:"object"},limitations:{type:"array",maxItems:100,items:{type:"string",maxLength:1000}},
  next_action:{type:"string",maxLength:2000},evidence:{type:"array",maxItems:100,items:{type:"object"}}
},additionalProperties:false};
const stepSchema = {type:"object",properties:{
  key:{type:"string",pattern:"^[a-z0-9][a-z0-9_-]{0,31}$"},
  operation:{type:"string",enum:["health_probe","sha256_verify","github_repository_status","github_commit_status","github_workflow_status","github_branch_head","github_actions_for_branch","qualification_collect","qualification_verify","qualification_checkpoint"]},
  input:{type:"object"},depends_on:{type:"array",maxItems:31,items:{type:"string"}},
  max_attempts:{type:"integer",minimum:1,maximum:5},timeout_ms:{type:"integer",minimum:1000,maximum:30000}
},required:["key","operation"],additionalProperties:false};
const def = (name,description,properties,required,write=false,destructive=false) => ({
  name, description, inputSchema:{type:"object",properties,required,additionalProperties:false},
  annotations:{readOnlyHint:!write,destructiveHint:destructive,idempotentHint:!write,openWorldHint:false},
  securitySchemes:[{type:"oauth2",scopes:write?[READ,WRITE]:[READ]}],
  _meta:{securitySchemes:[{type:"oauth2",scopes:write?[READ,WRITE]:[READ]}]}
});
const project = {type:"string",pattern:"^[a-z0-9][a-z0-9_-]{0,63}$"};
const taskId = {type:"string",pattern:"^[a-f0-9-]{36}$"};
const workflowRef = {project,workflow_id:workflowId};
const tools = [
  def("task_submit","Queue a bounded health probe or SHA-256 verification for the server scheduler. No arbitrary commands or external writes.",{project,idempotency_key:{type:"string",pattern:"^[a-zA-Z0-9_-]{8,64}$"},kind:{type:"string",enum:["health_probe","sha256_verify"]},payload:{type:"object",description:"Use {} for health_probe; use {text, expected_sha256} for sha256_verify.",properties:{text:{type:"string",maxLength:4096},expected_sha256:{type:"string",pattern:"^[a-f0-9]{64}$"}},additionalProperties:false}},["project","idempotency_key","kind","payload"],true),
  def("task_status","Read persisted task state and verification evidence.",{project,task_id:taskId},["project","task_id"]),
  def("task_cancel","Cancel a queued diagnostic task; running and terminal tasks are not changed.",{project,task_id:taskId},["project","task_id"],true,true),
  def("whoami","Verify authenticated owner identity and granted checkpoint scopes.",{},[]),
  def("checkpoint_get","Read a legacy project checkpoint and its revision.",{project},["project"]),
  def("checkpoint_put","Create or replace a legacy checkpoint using an expected revision. Never store passwords, credentials or private keys.",{project,expected_revision:{type:"integer",minimum:0,maximum:2147483646},value:{type:"string",maxLength:8192}},["project","expected_revision","value"],true),
  def("project_create","Create isolated structured project memory. Records are data only; secrets, tokens, credentials and private keys are rejected.",{project,record:recordSchema},["project","record"],true),
  def("project_get","Read the current structured project record and revision.",{project},["project"]),
  def("project_update","Patch project memory with optimistic revision checking; each accepted revision is retained in history.",{project,expected_revision:{type:"integer",minimum:1},patch:recordSchema},["project","expected_revision","patch"],true),
  def("project_history","Read prior project memory revisions.",{project,limit:{type:"integer",minimum:1,maximum:50}},["project","limit"]),
  def("project_resume","Read a saved project state and indicate whether external repository reconciliation is required.",{project},["project"]),
  def("workflow_create","Create an idempotent bounded DAG workflow. Reusing an idempotency key with the same definition returns the existing workflow; a different definition is rejected. Only bounded health, SHA-256 and public GitHub read operations, plus a fixed Execution Guard qualification pipeline with its own write-once evidence checkpoint, are executable.",{project,name:{type:"string",minLength:1,maxLength:160},idempotency_key:{type:"string",pattern:"^[A-Za-z0-9_-]{8,64}$"},steps:{type:"array",minItems:1,maxItems:32,items:stepSchema}},["project","name","idempotency_key","steps"],true),
  def("workflow_start","Start a newly created workflow; dependency-free steps become queued.",workflowRef,["project","workflow_id"],true),
  def("workflow_status","Read workflow state, step states, results and verification evidence.",workflowRef,["project","workflow_id"]),
  def("workflow_pause","Pause new workflow steps while allowing an already-running bounded read to finish.",workflowRef,["project","workflow_id"],true),
  def("workflow_resume","Resume a paused workflow after dependency checks.",workflowRef,["project","workflow_id"],true),
  def("workflow_cancel","Cancel a workflow and prevent new steps from being claimed.",workflowRef,["project","workflow_id"],true,true),
  def("workflow_retry","Retry failed steps within their retry budget. Exhausted steps require a second explicit owner retry approval.",workflowRef,["project","workflow_id"],true),
  def("workflow_dependencies_get","Read the workflow dependency graph.",workflowRef,["project","workflow_id"]),
  def("task_evidence_get","Read the result and integrity evidence for one workflow step.",{project,workflow_id:workflowId,step_key:{type:"string",pattern:"^[a-z0-9][a-z0-9_-]{0,31}$"}},["project","workflow_id","step_key"]),
  def("github_repository_status","Read public GitHub repository metadata. Private repositories are not accessed; no GitHub token is stored.",{owner:{type:"string",maxLength:100},repo:{type:"string",maxLength:100}},["owner","repo"]),
  def("github_commit_status","Read public GitHub combined commit status.",{owner:{type:"string",maxLength:100},repo:{type:"string",maxLength:100},sha:{type:"string",pattern:"^(?:[a-f0-9]{40}|[a-f0-9]{64})$"}},["owner","repo","sha"]),
  def("github_workflow_status","Read public GitHub Actions run status. This does not dispatch, cancel or rerun workflows.",{owner:{type:"string",maxLength:100},repo:{type:"string",maxLength:100},run_id:{type:"integer",minimum:1}},["owner","repo","run_id"]),
  def("execution_audit","Read significant project and workflow audit events.",{project,limit:{type:"integer",minimum:1,maximum:100}},["project","limit"]),
  def("execution_finalize","Independently re-check workflow terminal state and the SHA-256 integrity of each stored result.",workflowRef,["project","workflow_id"]),
  def("system_health","Read database, persistence probe and per-owner workload counts.",{},[])
];
const adminTools=administrativeTools(def,tools);
const holderFields={project,executor:{type:"string",minLength:1,maxLength:64},task:{type:"string",minLength:1,maxLength:64},expected_head:{type:"string",pattern:"^[a-f0-9]{40}$"},expected_revision:{type:"integer",minimum:0,maximum:2147483646}};
const leaseFields={...holderFields,lease_id:taskId,generation:{type:"integer",minimum:1},fencing_token:{type:"integer",minimum:1}};
const fencedTools=[
 def("fenced_status","Read redacted protected checkpoint lease.",{project},["project"]),
 def("fenced_acquire","Acquire one server-minted session capability for a protected preview checkpoint.",holderFields,Object.keys(holderFields),true),
 def("fenced_heartbeat","Extend the exact active lease.",leaseFields,Object.keys(leaseFields),true),
 def("fenced_release","Revoke the exact active lease.",leaseFields,Object.keys(leaseFields),true),
 def("fenced_revoke","Explicit owner revocation of the exact protected checkpoint generation; no external process termination claim.",{project,expected_head:holderFields.expected_head,expected_revision:holderFields.expected_revision,generation:leaseFields.generation},["project","expected_head","expected_revision","generation"],true,true),
 def("fenced_commit","Atomically commit a protected checkpoint using the exact lease and operation ID.",{...leaseFields,operation_id:{type:"string",minLength:1,maxLength:64},value:{type:"string",maxLength:4096}},[...Object.keys(leaseFields),"operation_id","value"],true),
 def("fenced_project_commit","Create or replace a protected project record through the same lease and atomic checkpoint, with separate expected project revision.",{...leaseFields,operation_id:{type:"string",minLength:1,maxLength:64},expected_project_revision:{type:"integer",minimum:0,maximum:2147483646},record:{type:"object"}},[...Object.keys(leaseFields),"operation_id","expected_project_revision","record"],true),
 def("pilot_submit","Submit only the separately preauthorized fixed preview pilot.",{},[],true),
 def("pilot_status","Read fixed preview pilot status.",{},[]),
 def("pilot_cancel","Request cancellation; no claim of external process termination.",{},[],true),
 def("pilot_tick","Owner-authorized bounded manual tick of the preauthorized preview pilot. Not autonomous Cron.",{},[],true)
];
const fencedNames=new Set(fencedTools.map(x=>x.name));
const preflightTool=def("pilot_machine_preflight","Owner-only Preview machine authentication and Actions catalog diagnostic; issues and revokes an installation token without dispatch, slot reservation or permit consumption.",{},[],true);
function json(value, status=200) { return Response.json(value,{status,headers:{"Cache-Control":"no-store"}}); }
function validArgs(args,keys) {return args && typeof args==="object" && !Array.isArray(args) && Object.keys(args).length===keys.length && keys.every(k=>Object.hasOwn(args,k));}
// Validate the declared schema centrally before any tool handler, including types
// that RegExp.test would otherwise coerce. Scope checks take precedence.
export function matchesSchema(value,schema){
  if(!schema||typeof schema!=="object")return false;
  if(schema.enum&&!schema.enum.includes(value))return false;
  if(schema.type==="object"){
    if(!value||typeof value!=="object"||Array.isArray(value))return false;
    if((schema.required||[]).some(k=>!Object.hasOwn(value,k)))return false;
    return Object.entries(value).every(([k,v])=>Object.hasOwn(schema.properties||{},k)?matchesSchema(v,schema.properties[k]):schema.additionalProperties!==false);
  }
  if(schema.type==="array")return Array.isArray(value)&&value.length>=(schema.minItems??0)&&value.length<=(schema.maxItems??Infinity)&&value.every(v=>!schema.items||matchesSchema(v,schema.items));
  if(schema.type==="string")return typeof value==="string"&&value.length>=(schema.minLength??0)&&value.length<=(schema.maxLength??Infinity)&&(!schema.pattern||new RegExp(schema.pattern).test(value));
  if(schema.type==="integer")return Number.isSafeInteger(value)&&value>=(schema.minimum??-Infinity)&&value<=(schema.maximum??Infinity);
  return !schema.type;
}
function containsSecret(value) {return typeof value==="string" && /(?:gh[pousr]_[A-Za-z0-9_]{20,}|Bearer\s+[A-Za-z0-9._~-]{20,}|-----BEGIN (?:RSA|OPENSSH|EC) PRIVATE KEY-----|AKIA[0-9A-Z]{16})/.test(value);}
function writeChallenge(description,env) {
  return {"mcp/www_authenticate":[
    "Bearer resource_metadata=\"" +authHost(env)+"/.well-known/oauth-protected-resource/mcp-private\", error=\"insufficient_scope\", error_description=\""+description+"\", scope=\""+READ+" "+WRITE+"\""
  ]};
}
const writeNames = new Set(["task_submit","task_cancel","checkpoint_put","project_create","project_update","workflow_create","workflow_start","workflow_pause","workflow_resume","workflow_cancel","workflow_retry"]);
const handlers = {
  project_create:(db,owner,args)=>projectCreate(db,owner,args),
  project_get:(db,owner,args)=>projectGet(db,owner,args),
  project_update:(db,owner,args)=>projectUpdate(db,owner,args),
  project_history:(db,owner,args)=>projectHistory(db,owner,args),
  project_resume:(db,owner,args)=>projectResume(db,owner,args),
  workflow_create:(db,owner,args)=>workflowCreate(db,owner,args),
  workflow_start:(db,owner,args)=>workflowStart(db,owner,args),
  workflow_status:(db,owner,args)=>workflowStatus(db,owner,args),
  workflow_pause:(db,owner,args)=>workflowPause(db,owner,args),
  workflow_resume:(db,owner,args)=>workflowResume(db,owner,args),
  workflow_cancel:(db,owner,args)=>workflowCancel(db,owner,args),
  workflow_retry:(db,owner,args)=>workflowRetry(db,owner,args),
  workflow_dependencies_get:(db,owner,args)=>workflowDependenciesGet(db,owner,args),
  task_evidence_get:(db,owner,args)=>taskEvidenceGet(db,owner,args),
  execution_audit:(db,owner,args)=>executionAudit(db,owner,args),
  execution_finalize:(db,owner,args)=>executionFinalize(db,owner,args),
  system_health:(db,owner,args)=>systemHealth(db,owner,args)
};
export async function privateFetch(request,env,ctx,{gitFetcher,machineFetcher}={}) {
  if (!isOwner(env,ctx)) return json({error:"forbidden"},403);
  const origin=request.headers.get("Origin");
  if (origin && ![authHost(env),"https://chatgpt.com","https://www.chatgpt.com"].includes(origin)) return json({error:"forbidden"},403);
  if (!ctx.auth.scope.includes(READ)) return json({error:"insufficient_scope"},403);
  if (request.method!=="POST") return new Response(null,{status:405,headers:{Allow:"POST","Cache-Control":"no-store"}});
  const length=Number(request.headers.get("Content-Length"));
  if(length>16384) return json({error:"request_too_large"},413);
  const reader=request.body?.getReader();
  let byteCount=0;const chunks=[];
  if(reader){while(true){const {done,value}=await reader.read();if(done)break;byteCount+=value.byteLength;if(byteCount>16384){await reader.cancel();return json({error:"request_too_large"},413);}chunks.push(value);}}
  const data=new Uint8Array(byteCount);let offset=0;for(const chunk of chunks){data.set(chunk,offset);offset+=chunk.length;}
  let m;try{m=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(data));}catch{return json({jsonrpc:"2.0",id:null,error:{code:-32700,message:"Parse error"}},400);}
  if(!m||Array.isArray(m)||m.jsonrpc!=="2.0"||typeof m.method!=="string")return json({jsonrpc:"2.0",id:null,error:{code:-32600,message:"Invalid request"}},400);
  if(!Object.hasOwn(m,"id"))return new Response(null,{status:202});
  const reply=result=>json({jsonrpc:"2.0",id:m.id,result});
  const rpcError=(code,message)=>json({jsonrpc:"2.0",id:m.id,error:{code,message}});
  let structured=false, requestedName;
  const result=(value,isError=false)=>structured?reply(structuredResult(requestedName,value,isError)):reply({content:[{type:"text",text:JSON.stringify(value)}],...(isError?{isError:true}:{})});
  if(m.method==="initialize"){
    const versions=["2025-03-26","2025-06-18","2025-11-25","2026-07-28"];
    const v=m.params?.protocolVersion;
    return reply({protocolVersion:versions.includes(v)?v:"2026-07-28",capabilities:{tools:{}},serverInfo:{name:"execution-guard-private",version:"0.6.0"}});
  }
  if(m.method==="ping")return reply({});
  // Preview has no Cron. The authenticated owner can advance an already
  // persisted qualification session without sharing the administrator tick secret.
  // This is a test-only RPC, not a public endpoint or a 27th MCP tool.
  if(m.method==="qualification/tick"){
    if(env.EG_ENVIRONMENT!=="preview"||env.EG_PREVIEW_BROWSER_QUALIFICATION!=="true"||new URL(request.url).origin!==PREVIEW_HOST)return rpcError(-32601,"Method not found");
    if(!ctx.auth.scope.includes(WRITE))return rpcError(-32602,"Write scope required");
    const key=m.params?.proof_project;
    if(!validArgs(m.params,["proof_project"])||typeof key!=="string"||!/^eg-qualification-browser-[a-f0-9-]{36}-p$/.test(key))return rpcError(-32602,"Invalid qualification project");
    try{
      if(!await previewStorageReady(env))return rpcError(-32603,"Preview storage not qualified");
      const row=await env.DB.prepare("SELECT value FROM eg_checkpoints WHERE owner=? AND project=?").bind(ctx.props.userId,key).first();
      const proof=row?JSON.parse(row.value):null;
      if(!proof||proof.proof_project!==key||proof.project!==key.slice(0,-2)||proof.sha!==env.EG_RELEASE_SHA||proof.state!=="QUEUED"||proof.owner_verified!==true||!/^([a-f0-9-]{36})$/.test(proof.workflow_id||"")||!/^([a-f0-9-]{36})$/.test(proof.control_id||""))return rpcError(-32602,"No queued qualification session");
      const result=await runWorkflowBatch(env.DB,ctx.props.userId,1,githubReadFetcher(env),Date.now(),true);
      return reply({environment:"preview",executed:result.executed});
    }catch{return rpcError(-32603,"Qualification tick failed");}
  }
  // Experimental surface is off by default and cannot activate in production.
  const activeAdmin=env.EG_ENVIRONMENT==="preview"&&env.EG_ADMIN_GATEWAY_ENABLED==="true"&&await previewStorageReady(env).catch(()=>false);
  structured=activeAdmin&&env.EG_OUTPUT_SCHEMAS_ENABLED==="true"&&["2025-06-18","2025-11-25","2026-07-28"].includes(request.headers.get("MCP-Protocol-Version"));
  const activeFence=env.EG_ENVIRONMENT==="preview"&&env.EG_AGW14_CONTROL_ENABLED==="true"&&await previewStorageReady(env).catch(()=>false);
  const activePreflight=env.EG_ENVIRONMENT==="preview"&&env.EG_AGW18_PREFLIGHT_ENABLED==="true"&&new URL(request.url).origin===PREVIEW_HOST&&env.EG_OWNER_GITHUB_ID==="336868992"&&await previewStorageReady(env).catch(()=>false);
  const baseInventory=[...(activeAdmin?[...tools,...adminTools]:tools),...(activeFence?fencedTools:[]),...(activePreflight?[preflightTool]:[])];
  const inventory=structured?baseInventory.map(t=>OUTPUT_SCHEMAS[t.name]?{...t,outputSchema:OUTPUT_SCHEMAS[t.name]}:t):baseInventory;
  if(m.method==="tools/list")return reply({tools:inventory});
  if(m.method!=="tools/call")return rpcError(-32601,"Method not found");
  requestedName=m.params?.name;
  const name=activeAdmin?canonicalAdminName(requestedName):requestedName,args=m.params?.arguments===undefined?{}:m.params.arguments,owner=ctx.props.userId;
  const definition=inventory.find(t=>t.name===requestedName);
  if(definition&&(!writeNames.has(name)||ctx.auth.scope.includes(WRITE))&&!matchesSchema(args,definition.inputSchema))return rpcError(-32602,"Invalid arguments");
  // Protect preview projects even if the experimental control flag is turned off.
  // Canonical alias normalization precedes this gate; existing production API
  // is unchanged. No legacy project/workflow/task mutation for protected scope.
  if(env.EG_ENVIRONMENT==="preview"&&protectedProject(args?.project)&&writeNames.has(name))return result({error:"fencing_required"},true);
  if(name==="pilot_machine_preflight"){
    structured=false;
    if(!activePreflight||!definition||!validArgs(args,[]))return rpcError(-32602,"Invalid protected operation");
    if(!ctx.auth.scope.includes(WRITE))return result({error:"write_scope_required"},true);
    try{
      const app={app_id:Number(env.EG_AGW14_APP_ID),installation_id:Number(env.EG_AGW14_INSTALLATION_ID),private_key_pem:env.EG_AGW14_APP_PRIVATE_KEY};
      const r=await pilotMachinePreflight(app,env.EG_RELEASE_SHA,{fetcher:machineFetcher});
      return result(r,r.status!=="VERIFIED");
    }catch{return result({status:"DENIED",stage:"preflight"},true);}
  }
  if(fencedNames.has(name)){
    structured=false; // new experimental tools use text result until schemas qualify
    if(!activeFence||!definition||!matchesSchema(args,definition.inputSchema))return rpcError(-32602,"Invalid protected operation");
    if(!["fenced_status","pilot_status"].includes(name)&&!ctx.auth.scope.includes(WRITE))return result({error:"write_scope_required"},true);
    try{
      if(name.startsWith("fenced_")){
        if(typeof env.DB?.withSession!=="function"||containsSecret(args.value)||((pilotResultProject(args.project)||args.project?.startsWith("eg-fenced-git-"))&&name!=="fenced_status"))return result({status:"DENIED"},true);
        // Distinguish the deployed release from the live branch. The current
        // witness does not authorize resetting a project to a new Git HEAD.
        // Protective release/revoke must remain possible if GitHub is down.
        let head=args.expected_head??env.EG_RELEASE_SHA;
        if(!/^[a-f0-9]{40}$/.test(env.EG_RELEASE_SHA||""))return result({status:"DENIED"},true);
        if(["fenced_acquire","fenced_heartbeat","fenced_commit","fenced_project_commit"].includes(name)){
          const live=await readProtectedGitHead(gitFetcher);
          if(!live||live.head!==args.expected_head)return result({status:"DENIED",reason:"live_head_unverified_or_changed"},true);
          head=live.head;
        }
        const r=await fencedCall(env.DB.withSession("first-primary"),owner,name,args,head);
        if(name==="fenced_status")r.release_sha=env.EG_RELEASE_SHA;
        return result(r,r.status==="DENIED");
      }
      const c=await pilotControlConfig(env);if(!c)return result({status:"DENIED"},true);
      const r=await ({pilot_submit:pilotSubmit,pilot_status:pilotStatus,pilot_cancel:pilotCancel,pilot_tick:pilotTick}[name])(c);
      return result(r,r.status==="DENIED"||r.outcome==="DENIED");
    }catch{return result({error:"protected_storage_or_control_error"},true);}
  }
  if(activeAdmin)try {
    const admin=await handleAdministrative(name,args,ctx.auth.scope,{health:()=>systemHealth(env.DB,owner,{}),github:()=>githubRepositoryStatus({owner:"19wolfalone92",repo:"Execution-Guard"},githubReadFetcher(env))});
    if(admin!==undefined)return result(admin,!!admin.error);
  }catch{return result({error:"administrative_probe_error"},true);}
  if(name==="whoami"){if(!validArgs(args,[]))return rpcError(-32602,"Invalid arguments");return result({authenticated:true,owner_verified:true,scopes:ctx.auth.scope});}
  if(["task_submit","task_status","task_cancel"].includes(name)){
    if(name!=="task_status"&&!ctx.auth.scope.includes(WRITE))return reply({isError:true,content:[{type:"text",text:"Write scope required"}],_meta:writeChallenge("Task write scope required",env)});
    try{const fn={task_submit:taskSubmit,task_status:taskStatus,task_cancel:taskCancel}[name];const r=await fn(env.DB,owner,args);return result(r,!!r.error);}catch{return result({error:"storage_error"},true);}
  }
  if(name==="checkpoint_get"||name==="checkpoint_put"){
    const write=name==="checkpoint_put";
    if(write&&!ctx.auth.scope.includes(WRITE))return reply({isError:true,content:[{type:"text",text:"Write scope required"}],_meta:writeChallenge("Checkpoint write scope required",env)});
    if(!validArgs(args,write?["project","expected_revision","value"]:["project"])||typeof args.project!=="string"||!projectPattern.test(args.project))return rpcError(-32602,"Invalid arguments");
    if(write&&(!Number.isInteger(args.expected_revision)||args.expected_revision<0||args.expected_revision>2147483646||typeof args.value!=="string"||new TextEncoder().encode(args.value).length>8192||containsSecret(args.value)))return rpcError(-32602,"Invalid revision or value");
    try {
      if(!write){
        const table=await env.DB.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='eg_checkpoints'").first();
        if(!table)return result({project:args.project,found:false});
        const row=await env.DB.prepare("SELECT revision,value,updated_at FROM eg_checkpoints WHERE owner=? AND project=?").bind(owner,args.project).first();
        return result(row?{project:args.project,found:true,...row}:{project:args.project,found:false});
      }
      await env.DB.prepare(ddl).run();
      const now=new Date().toISOString();
      const change=args.expected_revision===0
        ? await env.DB.prepare("INSERT INTO eg_checkpoints (owner,project,revision,value,updated_at) VALUES (?,?,1,?,?) ON CONFLICT(owner,project) DO NOTHING").bind(owner,args.project,args.value,now).run()
        : await env.DB.prepare("UPDATE eg_checkpoints SET revision=revision+1,value=?,updated_at=? WHERE owner=? AND project=? AND revision=?").bind(args.value,now,owner,args.project,args.expected_revision).run();
      if(change?.meta?.changes!==1)return result({status:"conflict",project:args.project},true);
      return result({status:"saved",project:args.project,revision:args.expected_revision+1,updated_at:now});
    }catch{return result({status:"storage_error"},true);}
  }
  if(writeNames.has(name)&&!ctx.auth.scope.includes(WRITE))return reply({isError:true,content:[{type:"text",text:"Write scope required"}],_meta:writeChallenge("Project or workflow write scope required",env)});
  if(Object.hasOwn(handlers,name)){
    try{const r=await handlers[name](env.DB,owner,args);return result(r,!!r.error);}catch{return result({error:"execution_error"},true);}
  }
  if(name==="github_repository_status"||name==="github_commit_status"||name==="github_workflow_status"){
    try{
      const fn={github_repository_status:githubRepositoryStatus,github_commit_status:githubCommitStatus,github_workflow_status:githubWorkflowStatus}[name];
      const r=await fn(args,githubReadFetcher(env));
      return result(r,!!r.error);
    }catch{return result({error:"github_read_failed"},true);}
  }
  return rpcError(-32602,"Unknown tool");
}
