// Candidate extension for the existing authenticated private MCP endpoint.
// This module cannot grant scopes, change deployments, or establish new credentials.
export const ADMIN_ALIASES = Object.freeze({
  executor_submit: 'task_submit', executor_status: 'task_status',
  executor_cancel: 'task_cancel', admin_audit: 'execution_audit'
});
const aliasDescription = Object.freeze({
  executor_submit: 'Submit a bounded existing Pro scheduler task (health/SHA-256 only). Not a heavy executor.',
  executor_status: 'Read a bounded Pro task and its persisted result.',
  executor_cancel: 'Cancel an existing queued bounded task. Running tasks cannot be interrupted.',
  admin_audit: 'Read existing owner-scoped project and workflow audit events; not a new infrastructure audit.'
});
const schemaString = {type:'string',minLength:1,maxLength:80};
const project = {type:'string',pattern:'^[a-z0-9][a-z0-9_-]{0,63}$'};
const refs = Object.freeze([
  'Execution-Guard','Execution-Guard-Lab','Execution-Guard-GitHub','Execution-Bridge','Williams','Williams-AI','English'
]);
const readDefinitions = [
  ['admin_capabilities','Probe actual available server capabilities; external administrative providers remain blocked.',{},[]],
  ['admin_health','Check Pro scheduler persistence; does not establish a heavy executor connection.',{},[]],
  ['admin_permissions','Read scopes verified by the existing private MCP authorization gate.',{},[]],
  ['admin_resource_list','Read configured repository references, not an infrastructure inventory.',{},[]],
  ['admin_operation_validate','Validate a known operation against current provider evidence and authenticated scopes; does not execute it.',{operation:schemaString,project},['operation','project']],
  ['admin_operation_prepare','Report whether an administrative mutation can be prepared; no new administrative write adapter is connected.',{operation:schemaString,project},['operation','project']],
  ['admin_operation_status','Report unsupported administrative mutation status; bounded tasks use executor_status.',{},[]],
  ['executor_health','Check the existing bounded Pro scheduler and clearly identify the disconnected heavy executor.',{},[]],
  ['executor_capabilities','Read the existing bounded scheduler capabilities; no shell, compilation, or heavy execution.',{},[]]
];
export function administrativeTools(def, existing) {
  const added = readDefinitions.map(([name,description,props,required])=>def(name,description,props,required));
  for(const [name,target] of Object.entries(ADMIN_ALIASES)){
    const source=existing.find(x=>x.name===target);
    if(!source) throw new Error('Missing canonical tool '+target);
    added.push({...source,name,description:aliasDescription[name]});
  }
  return added;
}
const healthOk = x => x?.status==='online' && x?.database==='online' && x?.persistence_probe==='verified';
const githubOk = x => x?.verified===true && String(x?.repository?.full_name).toLowerCase()==='19wolfalone92/execution-guard';
const readonlyOps=['admin_capabilities','admin_health','admin_permissions','admin_resource_list','admin_operation_validate','executor_health','executor_capabilities','admin_audit'];
const boundedOps=['executor_submit','executor_cancel'];
const blockedSites=['sites_status','sites_versions','sites_acl','deployment_status','deployment_prepare','deployment_validate','deployment_execute','deployment_verify','deployment_rollback','storage_status','storage_backup','storage_backup_verify','storage_restore_prepare','storage_restore','storage_integrity_verify'];
const blockedExecutor=['executor_register','executor_connect','executor_disconnect','executor_artifacts'];
function entry(id,provider,ops,scope,mode,availability,evidence,blocker){
  return {capability_id:id,provider,supported_operations:ops,authentication_method:'existing owner-verified OAuth MCP',authorization_scope:scope,resource_scope:id==='github_public_read'?'public GitHub repository metadata':id==='bounded_executor'?'owner-scoped Pro tasks':'existing Pro endpoint only',read_write_mode:mode,approval_requirements:mode==='WRITE'?'existing authenticated eg:write scope; no new administrative grant':'existing authenticated eg:read scope',availability,last_verification:new Date().toISOString(),evidence,blocker_classification:blocker};
}
async function probe(fn){try{return await fn();}catch{return null;}}
export async function capabilityRegistry(deps,scopes){
  const h=await probe(deps.health), g=await probe(deps.github);
  const read=scopes.includes('eg:read'),write=scopes.includes('eg:write');
  const ok=read&&healthOk(h), gh=read&&githubOk(g);
  return [
    entry('admin_read','Execution Guard Pro',readonlyOps,['eg:read'],'READ_ONLY',read?'AVAILABLE':'NOT_SUPPORTED',{owner_gate:true},null),
    entry('bounded_executor_read','Execution Guard Pro D1 scheduler',['executor_status'],['eg:read'],'READ_ONLY',ok?'AVAILABLE':'NOT_VERIFIED',{database_online:h?.database==='online',persistence_verified:h?.persistence_probe==='verified'},ok?null:'PERSISTENCE_PROBE_UNVERIFIED'),
    entry('bounded_executor','Execution Guard Pro D1 scheduler',boundedOps,['eg:read','eg:write'],'WRITE',ok?(write?'AVAILABLE':'AVAILABLE WITH AUTHORIZATION'):'NOT_VERIFIED',{database_online:h?.database==='online',persistence_verified:h?.persistence_probe==='verified',operations:['health_probe','sha256_verify'],heavy_executor:false},ok?null:'PERSISTENCE_PROBE_UNVERIFIED'),
    entry('github_public_read','existing Pro GitHub reader',['github_repository_status'],['eg:read'],'READ_ONLY',gh?'AVAILABLE':'NOT_VERIFIED',{repository_verified:gh},gh?null:'GITHUB_PROBE_UNVERIFIED'),
    entry('github_other_reads','existing Pro GitHub reader',['github_commit_status','github_workflow_status'],['eg:read'],'READ_ONLY','NOT_VERIFIED',{repository_probe_verified:gh},'OPERATION_SPECIFIC_PROBE_REQUIRED'),
    entry('github_write','GitHub App adapter',[],[],'WRITE','EXTERNAL_BLOCKER',{server_adapter:false},'NO_AUTHORIZED_SERVER_ADAPTER'),
    entry('plugin_management','Plugin Creator',[],[],'READ_ONLY','EXTERNAL_BLOCKER',{server_adapter:false},'CHAT_CONNECTOR_NOT_SERVER_CREDENTIAL'),
    entry('heavy_executor','External executor',[],[],'WRITE','EXTERNAL_BLOCKER',{connected:false,unsupported_operations:blockedExecutor},'NOT_CONNECTED'),
    entry('sites_control','OpenAI Sites',[],[],'WRITE','EXTERNAL_BLOCKER',{server_adapter:false,unsupported_operations:blockedSites},'NO_OFFICIAL_ADMIN_ADAPTER'),
    entry('infrastructure_control','Cloudflare or storage provider',[],[],'WRITE','EXTERNAL_BLOCKER',{server_adapter:false},'NO_AUTHORIZED_INFRASTRUCTURE_ADAPTER')
  ];
}
export function canonicalAdminName(name){return Object.hasOwn(ADMIN_ALIASES,name)?ADMIN_ALIASES[name]:name;}
export async function handleAdministrative(name,args,scopes,deps){
  // The caller MUST be privateFetch after isOwner and eg:read checks. Defense in depth.
  if(!readDefinitions.some(x=>x[0]===name))return undefined;
  if(!Array.isArray(scopes)||!scopes.includes('eg:read'))return {error:'insufficient_scope'};
  if(name==='admin_permissions')return {owner_verified:true,scopes:scopes.filter(x=>['eg:read','eg:write'].includes(x)),administrative_control:false,heavy_executor:false};
  if(name==='admin_resource_list')return {scope:'configured repository references only',resources:refs.map(repo=>({repo:'19wolfalone92/'+repo,live_inventory_verified:false}))};
  if(name==='admin_health'||name==='executor_health'||name==='executor_capabilities'){
    const h=await probe(deps.health); const verified=healthOk(h);
    return {bounded_executor:verified?'AVAILABLE':'NOT_VERIFIED',heavy_executor:'NOT_CONNECTED',persistence_verified:verified,operations:verified?['health_probe','sha256_verify']:[],running_cancel_supported:false};
  }
  if(name==='admin_operation_prepare'||name==='admin_operation_status')return {availability:'EXTERNAL_BLOCKER',prepared:false,executed:false,reason:'NO_ADMINISTRATIVE_WRITE_ADAPTER'};
  const capabilities=await capabilityRegistry(deps,scopes);
  if(name==='admin_capabilities')return {capabilities};
  if(name==='admin_operation_validate'){
    const entry=capabilities.find(x=>x.supported_operations.includes(args.operation));
    const allowed=!!entry&&entry.availability==='AVAILABLE'&&(!['executor_submit','executor_cancel'].includes(args.operation)||scopes.includes('eg:write'));
    return {operation:args.operation,project:args.project,capability_validated:allowed,resource_validated:false,validated:false,availability:entry?.availability??'EXTERNAL_BLOCKER',executed:false,scope:'capability and OAuth scope only; canonical handler still validates resource and arguments'};
  }
  return {error:'unknown_operation'};
}
