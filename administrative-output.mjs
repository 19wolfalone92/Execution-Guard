// AGW3 isolated, version-gated output contract. No authorization or side effects.
const str=(maxLength=8192,minLength=0)=>({type:'string',minLength,maxLength});
const en=(...values)=>({enum:values});
const int=(minimum=0,maximum=Number.MAX_SAFE_INTEGER)=>({type:'integer',minimum,maximum});
const bool={type:'boolean'}, nil={type:'null'}, sha={type:'string',pattern:'^[a-f0-9]{64}$'}, gitsha={type:'string',pattern:'^(?:[a-f0-9]{40}|[a-f0-9]{64})$'}, id={type:'string',pattern:'^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$'}, project={type:'string',pattern:'^[a-z0-9][a-z0-9_-]{0,63}$'}, date={type:'string',pattern:'^\\d{4}-\\d{2}-\\d{2}T[^\\s]{1,35}$',maxLength:48};
const arr=(items,maxItems=100)=>({type:'array',items,maxItems});
const obj=(properties,required=Object.keys(properties))=>({type:'object',properties,required,additionalProperties:false});
const choice=(...anyOf)=>({anyOf}); const nullable=s=>choice(nil,s);
// Bounded recursive JSON for explicitly extensible user record fields and operation-specific payloads.
const jsonRef={$ref:'#/$defs/json'};
const dynamic={type:'object',maxProperties:256,additionalProperties:jsonRef};
const jsonDef=choice(nil,bool,{type:'number',minimum:-Number.MAX_SAFE_INTEGER,maximum:Number.MAX_SAFE_INTEGER},str(),arr(jsonRef,256),dynamic);
const root=(...variants)=>({type:'object',...(variants.length===1?variants[0]:choice(...variants)),$defs:{json:jsonDef}});
const ws=en('CREATED','QUEUED','BLOCKED','RUNNING','RETRYING','VERIFYING','SUCCEEDED','FAILED','CANCELLED','PAUSED','NEEDS_APPROVAL');
const op=en('health_probe','sha256_verify','github_repository_status','github_commit_status','github_workflow_status','github_branch_head','github_actions_for_branch','qualification_collect','qualification_verify','qualification_checkpoint');
const record=obj({goal:str(2000),rules:arr(str(1000),50),repository:obj({owner:str(100,1),repo:str(100,1)}),branch:str(255),commit:str(64),pull_request:int(1),stage:str(200),completed:arr(str(500)),pending:arr(str(500)),errors:arr(str(1000)),tests:dynamic,limitations:arr(str(1000)),next_action:str(2000),evidence:arr(dynamic)},[]);
const missing=obj({found:en(false)}), projectMissing=obj({project,found:en(false)});
const taskFields={found:en(true),task_id:id,project,kind:en('health_probe','sha256_verify'),state:en('queued','running','succeeded','failed','cancelled'),attempts:int(),created_at:int(),updated_at:int(),result:nullable(choice(obj({verified:bool,sha256:sha,expected_sha256:sha}),obj({verified:bool,database:en('online'),persistence_probe:en('verified'),checked_at:date}))),error_code:nullable(str(256))};
const projectFields={project,found:en(true),revision:int(1),record,created_at:date,updated_at:date};
const evidence=nullable(obj({verified:bool,operation:op,checked_at:date,result_sha256:sha}));
const step=obj({id,key:str(32,1),operation:op,depends_on:arr(str(32,1),31),state:ws,attempts:int(),max_attempts:int(1,5),created_at:date,updated_at:date,result:nullable(dynamic),evidence,error_code:nullable(str(256))});
const workflow=obj({id,project,name:str(160,1),state:ws,created_at:date,updated_at:date,finished_at:nullable(date),error_code:nullable(str(256))});
const transition=(status,extra={})=>root(obj({status:en(status),workflow_id:id,...extra}));
const availability=en('AVAILABLE','AVAILABLE WITH AUTHORIZATION','NOT_SUPPORTED','NOT_VERIFIED','EXTERNAL_BLOCKER');
const capability=obj({capability_id:str(80,1),provider:str(160,1),supported_operations:arr(str(80,1)),authentication_method:str(200,1),authorization_scope:arr(en('eg:read','eg:write'),2),resource_scope:str(200,1),read_write_mode:en('READ_ONLY','WRITE'),approval_requirements:str(200,1),availability,last_verification:date,evidence:dynamic,blocker_classification:nullable(str(100))});
const bounded=root(obj({bounded_executor:en('AVAILABLE','NOT_VERIFIED'),heavy_executor:en('NOT_CONNECTED'),persistence_verified:bool,operations:arr(en('health_probe','sha256_verify'),2),running_cancel_supported:en(false)}));
const notPrepared=root(obj({availability:en('EXTERNAL_BLOCKER'),prepared:en(false),executed:en(false),reason:en('NO_ADMINISTRATIVE_WRITE_ADAPTER')}));
const githubSource=en('GitHub public REST API');
const repoView=obj({id:int(1),full_name:str(201,1),private:bool,archived:bool,default_branch:str(255,1),updated_at:date},['id','full_name','private','archived','default_branch']);
const statusState=en('error','failure','pending','success','expected');
const schemas={
 task_submit:root(obj({...taskFields,deduplicated:bool})),task_status:root(missing,obj(taskFields)),task_cancel:root(missing,obj({found:en(false),cancelled_now:bool}),obj({...taskFields,cancelled_now:bool})),
 whoami:root(obj({authenticated:en(true),owner_verified:en(true),scopes:arr(en('eg:read','eg:write'),2)})),
 checkpoint_get:root(projectMissing,obj({project,found:en(true),revision:int(1),value:str(),updated_at:date})),checkpoint_put:root(obj({status:en('saved'),project,revision:int(1),updated_at:date})),
 project_create:root(obj({status:en('created'),project,revision:int(1),created_at:date})),project_get:root(projectMissing,obj(projectFields)),project_update:root(obj({status:en('saved'),project,revision:int(1),updated_at:date})),project_history:root(obj({project,history:arr(obj({revision:int(1),record,updated_at:date}),50)})),project_resume:root(projectMissing,obj({...projectFields,reconcile_required:bool,resume_ready:en(true)})),
 workflow_create:root(obj({status:en('created'),workflow_id:id,project,state:en('CREATED'),steps:int(1,32),created_at:date,deduplicated:en(false)}),obj({status:en('existing'),workflow_id:id,project,state:ws,deduplicated:en(true)})),
 workflow_start:transition('started',{state:en('QUEUED')}),workflow_status:root(missing,obj({found:en(true),workflow,steps:arr(step,32)})),workflow_pause:transition('paused'),workflow_resume:transition('resumed',{state:ws}),workflow_cancel:transition('cancelled'),workflow_retry:root(obj({status:en('needs_approval'),workflow_id:id,reason:en('attempt_limit_reached')}),obj({status:en('retrying'),workflow_id:id,state:en('QUEUED'),steps:arr(str(32,1),32)})),workflow_dependencies_get:root(missing,obj({workflow_id:id,dependencies:arr(obj({key:str(32,1),depends_on:arr(str(32,1),31),dependents:arr(str(32,1),31)}),32)})),
 task_evidence_get:root(missing,obj({found:en(true),workflow_id:id,step_key:str(32,1),operation:op,state:ws,result:nullable(dynamic),evidence,error_code:nullable(str(256))})),execution_audit:root(obj({project,events:arr(obj({event:str(100,1),workflow_id:nullable(id),details:dynamic,created_at:date}))})),execution_finalize:root(missing,obj({workflow_id:id,state:ws,verified:bool,steps:int(0,32),verified_steps:int(0,32)})),system_health:root(obj({status:en('online','degraded'),database:en('online'),persistence_probe:en('verified','not_verified'),projects:int(),workflows:int(),tasks:int()}),obj({status:en('degraded'),database:en('not_verified')})),
 github_repository_status:root(obj({verified:bool,repository:repoView,checked_at:date,source:githubSource})),github_commit_status:root(obj({verified:bool,state:statusState,total_count:int(),statuses:arr(obj({context:str(255),state:statusState,description:nullable(str(1024)),updated_at:date},['context','state']),20),sha:gitsha,checked_at:date,source:githubSource})),github_workflow_status:root(obj({verified:bool,status:en('completed','queued','in_progress','requested','waiting','pending'),conclusion:nullable(en('success','failure','cancelled','skipped','timed_out','action_required','neutral','stale','startup_failure')),run_id:int(1),run_number:int(1),head_sha:gitsha,html_url:str(2048,1),updated_at:date,checked_at:date,source:githubSource},['verified','status','conclusion','run_id','head_sha','checked_at','source'])),
 admin_capabilities:root(obj({capabilities:arr(capability,20)})),admin_health:bounded,admin_permissions:root(obj({owner_verified:en(true),scopes:arr(en('eg:read','eg:write'),2),administrative_control:en(false),heavy_executor:en(false)})),admin_resource_list:root(obj({scope:en('configured repository references only'),resources:arr(obj({repo:str(201,1),live_inventory_verified:en(false)}),7)})),admin_operation_validate:root(obj({operation:str(80,1),project,capability_validated:bool,resource_validated:en(false),validated:en(false),availability,executed:en(false),scope:str(200,1)})),admin_operation_prepare:notPrepared,admin_operation_status:notPrepared,executor_health:bounded,executor_capabilities:bounded
};
for(const [alias,canonical] of Object.entries({executor_submit:'task_submit',executor_status:'task_status',executor_cancel:'task_cancel',admin_audit:'execution_audit'}))schemas[alias]=schemas[canonical];
export const OUTPUT_SCHEMAS=Object.freeze(schemas);
// Narrow JSON Schema subset: every keyword emitted above is evaluated; unknown refs denied.
export function validOutput(name,value){
 const schema=OUTPUT_SCHEMAS[name];if(!Object.hasOwn(OUTPUT_SCHEMAS,name)||!schema)return false;
 let budget=100000;
 function check(s,v,depth=0){
  if(--budget<0||depth>32)return false;
  if(s.$ref)return s.$ref==='#/$defs/json'&&check(schema.$defs.json,v,depth+1);
  if(s.enum&&!s.enum.includes(v))return false;
  if(s.anyOf&&!s.anyOf.some(x=>check(x,v,depth+1)))return false;
  if(s.type==='null')return v===null;
  if(s.type==='boolean')return typeof v==='boolean';
  if(s.type==='string')return typeof v==='string'&&[...v].length>=(s.minLength??0)&&[...v].length<=(s.maxLength??Infinity)&&(!s.pattern||new RegExp(s.pattern).test(v));
  if(s.type==='integer'||s.type==='number')return typeof v==='number'&&Number.isFinite(v)&&(s.type!=='integer'||Number.isSafeInteger(v))&&v>=(s.minimum??-Infinity)&&v<=(s.maximum??Infinity);
  if(s.type==='array')return Array.isArray(v)&&v.length<=(s.maxItems??Infinity)&&v.every(x=>check(s.items,x,depth+1));
  if(s.type==='object')return v!==null&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length<=(s.maxProperties??Infinity)&&(s.required??[]).every(k=>Object.hasOwn(v,k))&&Object.entries(v).every(([k,x])=>Object.hasOwn(s.properties??{},k)?check(s.properties[k],x,depth+1):s.additionalProperties===false?false:typeof s.additionalProperties==='object'?check(s.additionalProperties,x,depth+1):true);
  return true;
 }
 try{return check(schema,value)&&new TextEncoder().encode(JSON.stringify(value)).length<=2*1024*1024;}catch{return false;}
}
export function structuredResult(name,value,isError=false){
 // Errors intentionally keep legacy content; a failed response after a mutation is NOT retry authorization.
 const text=JSON.stringify(value);
 // Defense in depth for structured Preview; recognition is not exhaustive secret detection.
 if(/(?:gh[pousr]_[A-Za-z0-9_]{20,}|Bearer\s+[A-Za-z0-9._~-]{20,}|sk-[A-Za-z0-9]{20,}|-----BEGIN (?:RSA|OPENSSH|EC)? ?PRIVATE KEY-----|AKIA[0-9A-Z]{16}|\"(?:access_token|refresh_token|client_secret|private_key|password)\"\s*:\s*\"[^\"]+\")/i.test(text))return {content:[{type:'text',text:'{"error":"output_redacted","reconcile_required":true}'}],isError:true};
 if(isError)return {content:[{type:'text',text}],isError:true};
 const parsed=JSON.parse(text); // normalize omitted undefined GitHub metadata exactly as on the wire
 if(!validOutput(name,parsed))return {content:[{type:'text',text:'{"error":"output_contract_violation","reconcile_required":true}'}],isError:true};
 return {content:[{type:'text',text}],structuredContent:parsed};
}
