// AGW9 candidate. Separate machine transport and runner admission; no production
// activation, no token obtained from ChatGPT, no arbitrary repository or operation.
import {createPrivateKey, sign, createHash} from 'node:crypto';
import {verifyControlSchema} from './control-schema.mjs';
import {USAGE_READY_SQL} from './cloud-usage-accounting.mjs';
import {claimDispatchOnce, recordDispatchResponse, readCloudAttempt, reconcileCloudRun,
  claimCloudExecutionOnce, correlationTitle, fixedOperationFingerprint, cloudDailyBindings, cloudDayStart} from './cloud-dispatch-ledger.mjs';
const REPO='19wolfalone92/Execution-Guard', REPO_ID=1471469300, OWNER_ID='336868992';
const REF='feature/administrative-gateway-agw1-20261202';
const WORKFLOW='.github/workflows/cloud-machine-pilot.yml';
export const PILOT_WORKFLOW_BLOB='309897dc9033bf0a1e11a9ef8d0fb8aa8c7d1503';
const PROJECT='execution-guard-admin-gateway';
const ISSUER='https://token.actions.githubusercontent.com';
const JWKS=ISSUER+'/.well-known/jwks';
const API='https://api.github.com/repos/'+REPO;
const hex40=/^[a-f0-9]{40}$/, hex64=/^[a-f0-9]{64}$/;
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const integer=x=>Number.isSafeInteger(x)&&x>0;
const object=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const exact=(x,keys)=>object(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
const validPolicy=p=>exact(p,['head','tree','workflow_id','actor_id','approved_until_ms','billing_verified_until_ms'])&&typeof p.head==='string'&&hex40.test(p.head)&&typeof p.tree==='string'&&hex40.test(p.tree)&&integer(p.workflow_id)&&typeof p.actor_id==='string'&&/^[1-9][0-9]{0,15}$/.test(p.actor_id)&&p.actor_id!==OWNER_ID&&integer(p.approved_until_ms)&&integer(p.billing_verified_until_ms);
const validBody=b=>exact(b,['attempt_id','generation','fence','run_id'])&&typeof b.attempt_id==='string'&&uuid.test(b.attempt_id)&&integer(b.generation)&&typeof b.fence==='string'&&hex64.test(b.fence)&&integer(b.run_id);
const validClock=(p,now)=>validPolicy(p)&&integer(now)&&p.approved_until_ms>now&&p.billing_verified_until_ms>now;
const permitMatches=(a,p,now)=>a&&validClock(p,now)&&a.owner===OWNER_ID&&a.project===PROJECT&&a.permit?.repository_id===REPO_ID&&a.permit?.workflow_id===p.workflow_id&&a.permit?.ref===REF&&a.permit?.head===p.head&&a.permit?.tree===p.tree&&a.permit?.operation==='fixed-arithmetic-v1'&&a.permit?.operation_fingerprint===fixedOperationFingerprint&&a.deadline>now&&a.deadline<=Math.min(p.approved_until_ms,p.billing_verified_until_ms)&&a.resources?.cost_microusd===0&&a.resources?.artifact_bytes===0&&a.resources?.github_requests>=80&&a.resources?.wall_ms>=120000&&a.daily_start===cloudDayStart(now)&&a.resources?.d1_writes>=128&&a.resources?.d1_reads>=4096;
export function validPilotControlPermit(p,policy,now){return !!p&&validPolicy(policy)&&p.owner===OWNER_ID&&p.project===PROJECT&&p.repository_id===REPO_ID&&p.workflow_id===policy.workflow_id&&p.ref===REF&&p.head===policy.head&&p.tree===policy.tree&&p.operation==='fixed-arithmetic-v1'&&p.operation_fingerprint===fixedOperationFingerprint&&p.resources?.d1_writes>=128&&p.resources?.d1_reads>=4096&&p.resources?.github_requests>=80&&p.resources?.cost_microusd===0&&p.resources?.artifact_bytes===0&&(now===undefined||validClock(policy,now)&&p.deadline_ms>now&&p.deadline_ms<=Math.min(policy.approved_until_ms,policy.billing_verified_until_ms));}
export const pilotAudience=(b)=>'https://execution-guard.invalid/agw9/'+b.attempt_id+'/'+b.generation+'/'+b.fence;
// Explicit manual redirects for pre-2026-12-22 workerd compatibility; every
// consumer rejects all 3xx without following Location. No secrets
// in exception messages; streaming is bounded before parsing JSON.
async function boundedJSON(response,max=262144){
 if(!response.body)throw Error('missing_body');
 const reader=response.body.getReader(), chunks=[];let total=0;
 try{for(;;){const {done,value}=await reader.read();if(done)break;total+=value.byteLength;if(total>max)throw Error('body_limit');chunks.push(value);}}
 finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
 const bytes=new Uint8Array(total);let n=0;for(const c of chunks){bytes.set(c,n);n+=c.byteLength;}
 const v=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));if(!object(v))throw Error('not_object');return v;
}
const b64=s=>{if(typeof s!=='string'||!s.length||!/^[A-Za-z0-9_-]+$/.test(s)||s.length%4===1)throw Error('bad_base64');const b=Buffer.from(s,'base64url');if(b.toString('base64url')!==s)throw Error('noncanonical_base64');return b;};
const parse=s=>{const x=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(b64(s)));if(!object(x))throw Error('bad_json');return x;};
// workerd's global fetch must retain its receiver when passed as a callback.
const platformFetch=(...args)=>globalThis.fetch(...args);
const baseHeaders={'Accept':'application/vnd.github+json','User-Agent':'Execution-Guard-AGW9','X-GitHub-Api-Version':'2026-03-10'};
async function getJSON(fetcher,url,credential){
 const headers={...baseHeaders};if(credential)headers.Authorization='Bearer '+credential;
 const r=await fetcher(url,{method:'GET',headers,redirect:'manual',signal:AbortSignal.timeout(10000)});
 if(r.status!==200)throw Error('upstream_status');return {data:await boundedJSON(r),link:r.headers.get('Link')||''};
}
// Point-in-time public read for protected human checkpoint operations. No
// credentials or arbitrary repository/ref; no claim of cross-provider locking.
export async function readProtectedGitHead(fetcher=platformFetch){
 try{
 const repo=(await getJSON(fetcher,API)).data;
 if(repo.id!==REPO_ID||repo.full_name!==REPO||repo.private!==false||repo.default_branch!=='main')return null;
 const branch=(await getJSON(fetcher,API+'/branches/'+encodeURIComponent(REF))).data;
 if(branch.name!==REF||!hex40.test(branch.commit?.sha||''))return null;
 const head=branch.commit.sha,commit=(await getJSON(fetcher,API+'/git/commits/'+head)).data;
 if(commit.sha!==head||!hex40.test(commit.tree?.sha||''))return null;
 return {head,tree:commit.tree.sha,repository_id:REPO_ID,ref:REF};
 }catch{return null;}
}
// Only a separately authorized selected-repository App; never the existing
// Connector installation. Both legacy and new stateless ghs token formats are
// treated as opaque bearer credentials. No token leaves the Worker process.
const appConfig=a=>exact(a,['app_id','installation_id','private_key_pem'])&&integer(a.app_id)&&integer(a.installation_id)&&a.installation_id!==168092424&&typeof a.private_key_pem==='string'&&a.private_key_pem.length<=8192&&/^-----BEGIN (?:RSA )?PRIVATE KEY-----/.test(a.private_key_pem);
const permissions={actions:'write',contents:'read',metadata:'read'};
const tokenFormat=t=>typeof t==='string'&&t.startsWith('ghs_')&&t.length>=24&&t.length<=8192&&/^[A-Za-z0-9._-]+$/.test(t);
const encoded=x=>Buffer.from(JSON.stringify(x)).toString('base64url');
async function mintPilotCredential(app,expectedActor,now,fetcher,onIssued=()=>{},trace=()=>{}){
 if(!appConfig(app)||!integer(now))return null;
 trace('key_import');
 const key=createPrivateKey(app.private_key_pem);
 trace('key_details');
 const bits=key.asymmetricKeyDetails?.modulusLength;
 if(key.asymmetricKeyType!=='rsa'||!integer(bits)||bits<2048||bits>4096)return null;
 trace('jwt_sign');
 const sec=Math.floor(now/1000), message=encoded({alg:'RS256',typ:'JWT'})+'.'+encoded({iat:sec-60,exp:sec+480,iss:String(app.app_id)});
 const jwt=message+'.'+sign('RSA-SHA256',Buffer.from(message),key).toString('base64url');
 const url='https://api.github.com/app/installations/'+app.installation_id;
 trace('installation');
 const installation=(await getJSON(fetcher,url,jwt)).data;
 if(installation.id!==app.installation_id||installation.app_id!==app.app_id||String(installation.account?.id)!==OWNER_ID||installation.repository_selection!=='selected'||installation.suspended_at!==null||typeof installation.app_slug!=='string'||!/^[a-z0-9][a-z0-9-]{0,99}$/.test(installation.app_slug)||!exact(installation.permissions,Object.keys(permissions))||Object.keys(permissions).some(k=>installation.permissions[k]!==permissions[k]))return null;
 trace('bot_actor');
 const bot=(await getJSON(fetcher,'https://api.github.com/users/'+encodeURIComponent(installation.app_slug+'[bot]'))).data;
 if(bot.type!=='Bot'||!integer(bot.id)||String(bot.id)===OWNER_ID||(expectedActor!==null&&String(bot.id)!==expectedActor)||bot.login!==installation.app_slug+'[bot]')return null;
 trace('token_issue');
 const response=await fetcher(url+'/access_tokens',{method:'POST',redirect:'manual',signal:AbortSignal.timeout(10000),headers:{...baseHeaders,'Content-Type':'application/json',Authorization:'Bearer '+jwt},body:JSON.stringify({repository_ids:[REPO_ID],permissions})});
 if(response.status!==201){await response.body?.cancel().catch(()=>{});return null;}
 trace('token_claims');
 const data=await boundedJSON(response,65536), expiry=Date.parse(data.expires_at);
 // Retain a recognized issued token for cleanup even when its claims fail closed.
 if(tokenFormat(data.token))onIssued(data.token);
 if(!tokenFormat(data.token)||!integer(expiry)||expiry<=now||expiry>now+3660000||data.repository_selection!=='selected'||!Array.isArray(data.repositories)||data.repositories.length!==1||data.repositories[0]?.id!==REPO_ID||data.repositories[0]?.full_name!==REPO||!exact(data.permissions,Object.keys(permissions))||Object.keys(permissions).some(k=>data.permissions[k]!==permissions[k]))return null;
 return {token:data.token,expires_ms:expiry,actor_id:String(bot.id),actor_login:bot.login,permissions:{...permissions}};
}
async function mintPilotToken(app,policy,now,fetcher){
 // The dispatch path must still have a previously approved actor before issuing any token.
 if(!validPolicy(policy))return null;
 return mintPilotCredential(app,policy.actor_id,now,fetcher);
}

/** AGW18: Preview owner-only diagnostic; no DB, permit, slot, dispatch, or
 * arbitrary URL. Only the exact installed App, repository and registered
 * workflow may be inspected. Raw credentials remain process-local. */
export async function pilotMachinePreflight(app,head,{clock=Date.now,fetcher=platformFetch}={}){
 const workflowId=439493849;
 const denied=stage=>({status:'DENIED',stage,dispatches:0,permit_consumed:false,slot_reserved:false});
 if(!appConfig(app)||app.app_id!==6042433||app.installation_id!==188646393||!hex40.test(head||''))return denied('configuration');
 let credential=null,issuedToken=null,issueAttempted=false,result=denied('machine_identity'),stage='machine_identity',requests=0;
 const installationURL='https://api.github.com/app/installations/'+app.installation_id;
 const allowedGET=new Set([installationURL,API,API+'/actions/workflows/'+workflowId,API+'/branches/'+encodeURIComponent(REF),API+'/git/commits/'+head,API+'/contents/'+WORKFLOW+'?ref=main',API+'/contents/'+WORKFLOW+'?ref='+head]);
 const boundedFetch=async(url,opt)=>{
   const method=opt?.method;
   const botLookup=typeof url==='string'&&/^https:\/\/api\.github\.com\/users\/[a-z0-9][a-z0-9-]{0,99}%5Bbot%5D$/.test(url);
   if(++requests>12||opt?.redirect!=='manual'||!((method==='GET'&&(allowedGET.has(url)||botLookup))||(method==='POST'&&url===installationURL+'/access_tokens')||(method==='DELETE'&&url==='https://api.github.com/installation/token')))throw Error('preflight_transport_denied');
   if(method==='POST')issueAttempted=true;
   return fetcher(url,opt);
 };
 try{
   credential=await mintPilotCredential(app,null,clock(),boundedFetch,token=>{issuedToken=token;},s=>{stage=s;});
   if(!credential)throw Error('machine_identity');
   const get=async url=>(await getJSON(boundedFetch,url,credential.token)).data;
   stage='repository';const repo=await get(API);
   if(repo.id!==REPO_ID||repo.full_name!==REPO||repo.private!==false||repo.default_branch!=='main')throw Error('repository');
   stage='actions_catalog';const workflow=await get(API+'/actions/workflows/'+workflowId);
   if(workflow.id!==workflowId||workflow.path!==WORKFLOW||workflow.state!=='active')throw Error('catalog');
   stage='branch';const branch=await get(API+'/branches/'+encodeURIComponent(REF));
   if(branch.name!==REF||branch.commit?.sha!==head)throw Error('branch');
   stage='git_tree';const commit=await get(API+'/git/commits/'+head);
   if(commit.sha!==head||!hex40.test(commit.tree?.sha||''))throw Error('tree');
   stage='workflow_blob';for(const ref of ['main',head]){
      const item=await get(API+'/contents/'+WORKFLOW+'?ref='+ref);
      if(item.type!=='file'||item.path!==WORKFLOW||item.sha!==PILOT_WORKFLOW_BLOB)throw Error('workflow_blob');
   }
   stage='expiry';if(credential.expires_ms<=clock())throw Error('expiry');
   result={status:'VERIFIED',app_id:app.app_id,installation_id:app.installation_id,repository_id:REPO_ID,repository:REPO,actor_id:credential.actor_id,actor_login:credential.actor_login,permissions:credential.permissions,workflow_id:workflowId,workflow_state:'active',workflow_blob:PILOT_WORKFLOW_BLOB,head,tree:commit.tree.sha,expires_ms:credential.expires_ms,dispatches:0,permit_consumed:false,slot_reserved:false};
 }catch{result=denied(stage);}
 if(issuedToken){
   try{
     const r=await boundedFetch('https://api.github.com/installation/token',{method:'DELETE',redirect:'manual',signal:AbortSignal.timeout(10000),headers:{...baseHeaders,Authorization:'Bearer '+issuedToken}});
     await r.body?.cancel().catch(()=>{});
     result.credential_revoked=r.status===204;
   }catch{result.credential_revoked=false;}
   if(!result.credential_revoked&&result.status==='VERIFIED')result.status='REVOCATION_UNVERIFIED';
 }
 if(issueAttempted&&!issuedToken){result.credential_revoked=false;result.issuance_uncertain=true;}
 return {...result,github_requests:requests};
}

// All claims below are checked after a real RSA signature validation. The
// expected custom audience is scoped to one attempt and generation. It is not a secret.
export async function verifyPilotJWT(token,body,policy,now,fetcher=platformFetch,trace=()=>{}){
 try{
  if(!validBody(body)||!validClock(policy,now)||typeof token!=='string'||token.length>16384)return false;
  trace('jwt_input_valid');
  const parts=token.split('.');if(parts.length!==3)return false;
  const [h,c,s]=parts, header=parse(h), claims=parse(c), signature=b64(s);
  if(header.alg!=='RS256'||typeof header.kid!=='string'||!/^[A-Za-z0-9_-]{1,128}$/.test(header.kid)||header.crit!==undefined||header.jku!==undefined||header.jwk!==undefined||header.x5u!==undefined)return false;
  const sec=Math.floor(now/1000);
  if(claims.iss!==ISSUER||claims.aud!==pilotAudience(body)||claims.sub!=='repo:'+REPO+':ref:refs/heads/'+REF||claims.repository!==REPO||claims.repository_id!==String(REPO_ID)||claims.repository_owner_id!==OWNER_ID||claims.event_name!=='workflow_dispatch'||claims.ref!=='refs/heads/'+REF||claims.ref_type!=='branch'||claims.sha!==policy.head||claims.workflow_ref!==REPO+'/'+WORKFLOW+'@refs/heads/'+REF||claims.workflow_sha!==policy.head||claims.runner_environment!=='github-hosted'||claims.run_id!==String(body.run_id)||claims.run_attempt!=='1'||claims.actor_id!==policy.actor_id||claims.environment!==undefined||typeof claims.jti!=='string'||claims.jti.length<1||claims.jti.length>128)return false;
  if((claims.job_workflow_ref!==undefined&&claims.job_workflow_ref!==claims.workflow_ref)||(claims.job_workflow_sha!==undefined&&claims.job_workflow_sha!==claims.workflow_sha))return false;
  if(![claims.iat,claims.nbf,claims.exp].every(integer)||claims.iat>sec+30||claims.nbf>sec||claims.exp<=sec||claims.exp<=claims.iat||claims.exp-claims.iat>600||claims.nbf<claims.iat-60||claims.nbf>=claims.exp||sec-claims.iat>600)return false;
  trace('jwt_claims_valid');
  const r=await fetcher(JWKS,{method:'GET',redirect:'manual',headers:{Accept:'application/json'},signal:AbortSignal.timeout(10000)});if(r.status!==200)return false;
  trace('jwks_http_ok');
  const keys=(await boundedJSON(r,65536)).keys;if(!Array.isArray(keys)||keys.length>32)return false;
  const matches=keys.filter(k=>object(k)&&k.kid===header.kid);if(matches.length!==1)return false;
  const k=matches[0];if(k.kty!=='RSA'||(k.alg!==undefined&&k.alg!=='RS256')||(k.use!==undefined&&k.use!=='sig')||(k.key_ops!==undefined&&(!Array.isArray(k.key_ops)||!k.key_ops.includes('verify')))||k.d!==undefined||k.e!=='AQAB')return false;
  const modulus=b64(k.n);if(modulus.length<256||modulus.length>512||modulus[0]<128||signature.length!==modulus.length)return false;
  trace('jwks_key_valid');
  const key=await crypto.subtle.importKey('jwk',{kty:'RSA',n:k.n,e:k.e,alg:'RS256',ext:true},{name:'RSASSA-PKCS1-v1_5',hash:'SHA-256'},false,['verify']);
  const verified=await crypto.subtle.verify('RSASSA-PKCS1-v1_5',key,signature,new TextEncoder().encode(h+'.'+c));
  trace(verified?'jwt_signature_valid':'jwt_signature_denied');return verified;
 }catch(e){trace('jwt_error');trace(e instanceof TypeError?'jwt_type_error':e instanceof DOMException?'jwt_dom_error':'jwt_other_error');return false;}
}
// Fixed preflight and at most one external POST. Budget/permit policy is trusted
// operator data. It is NOT a substitute for real provider quota verification.
// Acknowledgement loss at any point is fail-closed. No scheduler wiring here.
export async function dispatchPilotOnce(db,attempt,policy,app,{clock=Date.now,fetcher=platformFetch}={}){
 const now=clock();
 if(!validClock(policy,now)||!appConfig(app)||!attempt||typeof attempt.attempt_id!=='string'||!uuid.test(attempt.attempt_id))return {status:'DENIED'};
 let a;try{a=await readCloudAttempt(db,OWNER_ID,PROJECT,attempt.attempt_id);if(!permitMatches(a,policy,now)||a.version!==attempt.version||a.fence!==attempt.fence)return {status:'DENIED'};
 a=await claimDispatchOnce(db,a,now);if(!a)return {status:'DENIED'};
 }catch{return {status:'RECOVERY_PENDING'};}
 try{
  const credential=await mintPilotToken(app,policy,clock(),fetcher);
  if(!credential||credential.expires_ms<a.deadline)return {status:'RECOVERY_PENDING'};
  const token=credential.token;
  const repo=(await getJSON(fetcher,API,token)).data;
  const workflow=(await getJSON(fetcher,API+'/actions/workflows/'+policy.workflow_id,token)).data;
  const ref=(await getJSON(fetcher,API+'/branches/'+encodeURIComponent(REF),token)).data;
  const commit=(await getJSON(fetcher,API+'/git/commits/'+policy.head,token)).data;
  const registered=(await getJSON(fetcher,API+'/contents/'+WORKFLOW+'?ref=main',token)).data;
  const candidate=(await getJSON(fetcher,API+'/contents/'+WORKFLOW+'?ref='+policy.head,token)).data;
  if(repo.id!==REPO_ID||repo.full_name!==REPO||repo.private!==false||repo.default_branch!=='main'||workflow.id!==policy.workflow_id||workflow.path!==WORKFLOW||workflow.state!=='active'||ref.commit?.sha!==policy.head||commit.sha!==policy.head||commit.tree?.sha!==policy.tree||registered.type!=='file'||registered.path!==WORKFLOW||registered.sha!==PILOT_WORKFLOW_BLOB||candidate.type!=='file'||candidate.path!==WORKFLOW||candidate.sha!==PILOT_WORKFLOW_BLOB)return {status:'RECOVERY_PENDING'};
  // Recheck local authorization/budget immediately before POST; cancellation or
  // revocation can race an external request. The runner must still pass admission.
  const latest=await readCloudAttempt(db,OWNER_ID,PROJECT,a.attempt_id);
  const sendTime=clock();
  if(!latest||latest.version!==a.version||latest.cancel_requested!==0||latest.quarantined!==0||!permitMatches(latest,policy,sendTime)||credential.expires_ms<=sendTime)return {status:'RECOVERY_PENDING'};
  const grant=await db.prepare(`SELECT a.attempt_id FROM eg_cloud_attempt a JOIN eg_cloud_authorization g ON g.attempt_id=a.attempt_id AND g.fence=a.fence WHERE a.attempt_id=? AND a.version=? AND a.state='DISPATCH_UNCERTAIN' AND a.consumed=1 AND a.cancel_requested=0 AND a.quarantined=0 AND a.deadline>? AND g.revoked=0 AND g.deadline=a.deadline AND ${USAGE_READY_SQL} AND json_type(a.resources_json,'$._eg_daily_start')='integer' AND json_extract(a.resources_json,'$._eg_daily_start')=? AND (SELECT COUNT(*) FROM eg_cloud_budget WHERE scope IN ('system',?,?,?) AND revision=json_extract(a.permit_json,'$.budget_revision') AND valid_until>=a.deadline)=4`).bind(a.attempt_id,a.version,sendTime,...cloudDailyBindings(OWNER_ID+'/'+PROJECT,sendTime)).first();
  if(!grant||clock()>=a.deadline)return {status:'RECOVERY_PENDING'};
  const r=await fetcher(API+'/actions/workflows/'+policy.workflow_id+'/dispatches',{method:'POST',redirect:'manual',signal:AbortSignal.timeout(10000),headers:{...baseHeaders,'Content-Type':'application/json',Authorization:'Bearer '+token},body:JSON.stringify({ref:REF,inputs:{attempt_id:a.attempt_id,generation:String(a.generation),fence:a.fence}})});
  let hint;if(r.status===200){try{const data=await boundedJSON(r,32768);if(integer(data.workflow_run_id))hint=data.workflow_run_id;}catch{/* unknown */}}
  else await r.body?.cancel().catch(()=>{});
  const saved=await recordDispatchResponse(db,a,{http_status:r.status,...(hint?{workflow_run_id:hint}:{})});
  return {status:saved?.delivery_state==='ACCEPTED'?'DISPATCH_ACCEPTED':'RECOVERY_PENDING'};
 }catch{return {status:'RECOVERY_PENDING'};}
}
// Normalize only independently fetched GitHub API data. Wrong actor, fork,
// workflow, ref or HEAD makes the correlated record invalid, triggering quarantine.
function normalized(r,a,policy){
 const trusted=r?.repository?.id===REPO_ID&&r?.head_repository?.id===REPO_ID&&String(r?.actor?.id)===policy.actor_id&&r?.actor?.type==='Bot'&&String(r?.triggering_actor?.id)===policy.actor_id&&r?.triggering_actor?.type==='Bot'&&r?.path===WORKFLOW;
 return {id:r?.id,run_attempt:r?.run_attempt,repository_id:trusted?REPO_ID:null,workflow_id:r?.workflow_id,event:r?.event,head_branch:r?.head_branch,head_sha:r?.head_sha,tree:policy.tree,display_title:r?.display_title,operation_fingerprint:a.permit.operation_fingerprint,status:r?.status,conclusion:r?.conclusion};
}
// Read-only bounded reconciliation of a consumed attempt. No token mint or POST.
export async function observePilotRun(db,a,policy,{fetcher=platformFetch}={}){
 if(!a?.consumed||!validPolicy(policy)||a.owner!==OWNER_ID||a.project!==PROJECT||a.permit.head!==policy.head||a.permit.tree!==policy.tree||a.permit.workflow_id!==policy.workflow_id)return null;
 try{
 const q=new URLSearchParams({head_sha:policy.head,event:'workflow_dispatch',branch:REF,per_page:'100'});
 const list=await getJSON(fetcher,API+'/actions/workflows/'+policy.workflow_id+'/runs?'+q);const rows=list.data.workflow_runs;
 if(!Array.isArray(rows)||rows.length>100||list.data.total_count!==rows.length||/rel=\"next\"/.test(list.link))return null;
 const commit=(await getJSON(fetcher,API+'/git/commits/'+policy.head)).data;if(commit.sha!==policy.head||commit.tree?.sha!==policy.tree)return null;
 const matched=rows.filter(r=>r?.display_title===correlationTitle(a)||r?.id===a.run_id);const observations=matched.map(r=>normalized(r,a,policy));
 if(matched.length===1){const live=normalized((await getJSON(fetcher,API+'/actions/runs/'+matched[0].id)).data,a,policy);if(Object.keys(observations[0]).some(k=>!['status','conclusion'].includes(k)&&observations[0][k]!==live[k]))return reconcileCloudRun(db,a,[observations[0],live],{complete:true});observations[0]=live;}
 return reconcileCloudRun(db,a,observations,{complete:true});
 }catch{return null;}
}

// Read-only independent platform observation. A GitHub terminal job is NOT
// evidence of physical containment. Only the existing fixed workflow qualifies.
// No token is forwarded to the one explicitly approved download host.
const digest=s=>createHash('sha256').update(s).digest('hex');
const stepName='Authenticated admission then fixed operation';
const logHost=h=>typeof h==='string'&&h.length<=253&&/^[a-z0-9][a-z0-9.-]*\.(?:actions\.githubusercontent\.com|blob\.core\.windows\.net)$/.test(h)&&!h.includes('..');
async function boundedLog(r,max=131072){
 if(r.status!==200||!r.body)throw Error('log_unavailable');
 const reader=r.body.getReader(), chunks=[];let total=0;
 try{for(;;){const {done,value}=await reader.read();if(done)break;total+=value.byteLength;if(total>max)throw Error('log_limit');chunks.push(value);}}
 finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
 const bytes=new Uint8Array(total);let n=0;for(const c of chunks){bytes.set(c,n);n+=c.byteLength;}
 return {text:new TextDecoder('utf-8',{fatal:true}).decode(bytes),sha256:digest(bytes),bytes:total};
}
const jobView=(j,a)=> {
 if(!j||!integer(j.id)||j.run_id!==a.run_id||j.head_sha!==a.permit.head||j.head_branch!==REF||j.workflow_name!=='Cloud machine pilot'||j.name!=='pilot'||j.status!=='completed'||j.conclusion!==a.observed_conclusion||!Array.isArray(j.labels)||j.labels.length!==1||j.labels[0]!=='ubuntu-latest'||!Array.isArray(j.steps)||j.steps.length>4||j.steps.length<1)return null;
 const steps=j.steps.map(x=>({number:x.number,name:x.name,status:x.status,conclusion:x.conclusion}));
 if(new Set(steps.map(x=>x.number)).size!==steps.length||steps.some(x=>!integer(x.number)||!['Set up job','Complete job',stepName].includes(x.name)||x.status!=='completed'||!['success','failure','cancelled','skipped'].includes(x.conclusion))||steps.filter(x=>x.name===stepName).length!==1)return null;
 if(j.conclusion==='success'&&steps.some(x=>x.conclusion!=='success'))return null;
 const start=Date.parse(j.started_at),end=Date.parse(j.completed_at);
 if(!Number.isFinite(start)||!Number.isFinite(end)||end<start||end-start>300000)return null;
 return {id:j.id,run_id:j.run_id,head_sha:j.head_sha,head_branch:j.head_branch,workflow_name:j.workflow_name,name:j.name,status:j.status,conclusion:j.conclusion,labels:j.labels,steps,started_at:j.started_at,completed_at:j.completed_at};
};
export async function verifyPilotPlatform(a,policy,{fetcher=platformFetch,approvedLogHost}={}){
 if(!a?.consumed||a.quarantined||a.state!=='TERMINATION_PENDING'||!integer(a.run_id)||!validPolicy(policy)||a.owner!==OWNER_ID||a.project!==PROJECT||a.permit.head!==policy.head||a.permit.tree!==policy.tree||a.permit.workflow_id!==policy.workflow_id||!['success','failure','cancelled'].includes(a.observed_conclusion)||!logHost(approvedLogHost))return null;
 try{
  const actual=(await getJSON(fetcher,API+'/actions/runs/'+a.run_id)).data;
  const run=normalized(actual,a,policy);
  if(run.id!==a.run_id||run.repository_id!==REPO_ID||run.workflow_id!==policy.workflow_id||run.run_attempt!==1||run.event!=='workflow_dispatch'||run.head_branch!==REF||run.head_sha!==policy.head||run.display_title!==correlationTitle(a)||run.status!=='completed'||run.conclusion!==a.observed_conclusion)return null;
  const commit=(await getJSON(fetcher,API+'/git/commits/'+policy.head)).data;
  if(commit.sha!==policy.head||commit.tree?.sha!==policy.tree)return null;
  const list=await getJSON(fetcher,API+'/actions/runs/'+a.run_id+'/attempts/1/jobs?per_page=10');
  if(list.data.total_count!==1||!Array.isArray(list.data.jobs)||list.data.jobs.length!==1||/rel="next"/.test(list.link))return null;
  const j=jobView(list.data.jobs[0],a);if(!j)return null;
  const direct=jobView((await getJSON(fetcher,API+'/actions/jobs/'+j.id)).data,a);
  if(!direct||JSON.stringify(j)!==JSON.stringify(direct))return null;
  const response=await fetcher(API+'/actions/jobs/'+j.id+'/logs',{method:'GET',headers:baseHeaders,redirect:'manual',signal:AbortSignal.timeout(10000)});
  let log;
  if(response.status===302){
   const raw=response.headers.get('Location');await response.body?.cancel().catch(()=>{});
   if(!raw||raw.length>8192)return null;const loc=new URL(raw);
   if(loc.protocol!=='https:'||loc.hostname!==approvedLogHost||loc.username||loc.password||loc.port||loc.hash)return null;
   // Signed URL is never logged, persisted or returned.
   log=await boundedLog(await fetcher(loc.toString(),{method:'GET',headers:{Accept:'text/plain'},redirect:'manual',signal:AbortSignal.timeout(10000)}));
  }else if(response.status===200)log=await boundedLog(response);
  else return null;
  const markers=log.text.split(/\r?\n/).map(x=>/^(?:\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z )?EG_AGW9_FIXED_OUTPUT_SHA256=([a-f0-9]{64})$/.exec(x)).filter(Boolean);
  if(markers.length>1||markers.some(x=>x[1]!==digest('42')))return null;
  if(run.conclusion==='success'&&(a.execution_claimed!==1||markers.length!==1))return null;
  const output=markers.length===1?markers[0][1]:digest('');
  const evidence=JSON.stringify({attempt_id:a.attempt_id,generation:a.generation,fence:a.fence,run,job:j,git_tree:policy.tree,workflow_blob:PILOT_WORKFLOW_BLOB,log_sha256:log.sha256,log_bytes:log.bytes,output_sha256:output,scope:'platform_terminal_only'});
  if(Buffer.byteLength(evidence)>8192)return null;
  return {evidence,proof:{run,conclusion:run.conclusion,platform_terminal:true,physical_termination:false,verification_scope:'platform_terminal_only',output_sha256:output,evidence_sha256:digest(evidence)}};
 }catch{return null;}
}

// Runner admission does not infer a run from a JWT alone. It independently
// correlates a complete, bounded list, then rechecks the exact run and commit.
export async function admitPilotRunner(db,body,token,policy,{clock=Date.now,fetcher=platformFetch,storageReady=async()=>false,trace=()=>{}}={}){
 const now=clock();
 if(!await verifyPilotJWT(token,body,policy,now,fetcher,trace))return false;
 try{
  if(!await storageReady())return false;
  trace('storage_ready');
  let a=await readCloudAttempt(db,OWNER_ID,PROJECT,body.attempt_id);
  if(!permitMatches(a,policy,now)||a.generation!==body.generation||a.fence!==body.fence||a.consumed!==1||a.execution_claimed!==0||a.cancel_requested!==0||a.quarantined!==0)return false;
  trace('ledger_eligible');
  const q=new URLSearchParams({head_sha:policy.head,event:'workflow_dispatch',branch:REF,per_page:'100'});
  const list=await getJSON(fetcher,API+'/actions/workflows/'+policy.workflow_id+'/runs?'+q);
  trace('run_list_read');
  const rows=list.data.workflow_runs;
  if(!Array.isArray(rows)||rows.length>100||list.data.total_count!==rows.length||/rel="next"/.test(list.link))return false;
  const correlated=rows.filter(r=>r?.display_title===correlationTitle(a)||r?.id===a.run_id);
  const commit=(await getJSON(fetcher,API+'/git/commits/'+policy.head)).data;
  if(commit.sha!==policy.head||commit.tree?.sha!==policy.tree)return false;
  trace('git_tree_valid');
  a=await reconcileCloudRun(db,a,correlated.map(r=>normalized(r,a,policy)),{complete:true});
  if(!a||a.quarantined||a.run_id!==body.run_id||a.cancel_requested!==0||a.execution_claimed!==0||a.state!=='RUNNING')return false;
  trace('reconciliation_valid');
  const live=(await getJSON(fetcher,API+'/actions/runs/'+body.run_id)).data;
  const observation=normalized(live,a,policy);
  // Direct authoritative disagreement is not a transient negative lookup.
  const prior=normalized(correlated[0],a,policy);
  if(Object.keys(prior).some(k=>!['status','conclusion'].includes(k)&&prior[k]!==observation[k])){
   await db.prepare(`UPDATE eg_cloud_attempt SET state='RECOVERY_PENDING',quarantined=1,version=version+1 WHERE attempt_id=? AND owner=? AND project=? AND fence=? AND version=? AND slot_released=0`).bind(a.attempt_id,a.owner,a.project,a.fence,a.version).run();
   return false;
  }
  if(observation.status!=='in_progress'){await reconcileCloudRun(db,a,[observation],{complete:true});return false;}
  const fresh=clock();
  // Recheck the already verified JWT's expiry after network delays.
  const expiry=parse(token.split('.')[1]).exp*1000;
  if(fresh>=expiry||!permitMatches(a,policy,fresh))return false;
  trace('run_identity_valid');
  const result=await claimCloudExecutionOnce(db,a,observation,fresh);
  trace(result?'grant_committed':'grant_denied');return !!result;
 }catch{trace('admission_error');return false;}
}
// Preview route is disabled unless an owner separately configures all fields.
// No raw error, token or response from GitHub is returned or logged.
export async function pilotAdmissionRoute(request,env,{origin,storageReady,fetcher=platformFetch,clock=Date.now}={}){
 const deny=(status=403)=>Response.json({admitted:false},{status,headers:{'Cache-Control':'no-store'}});
 if(env?.EG_ENVIRONMENT!=='preview'||env?.EG_OWNER_GITHUB_ID!==OWNER_ID||env?.EG_AGW14_CONTROL_ENABLED!=='true'||env?.EG_AGW9_ADMISSION_ENABLED!=='true'||!origin||new URL(request.url).origin!==origin||new URL(request.url).pathname!=='/qualification/agw9/admit')return deny(404);
 if(request.method!=='POST'||!/^application\/json(?:;|$)/i.test(request.headers.get('Content-Type')||''))return deny(405);
 try{
  const authorization=request.headers.get('Authorization')||'';
  const trace=env.EG_AGW9_QUALIFICATION_TRACE==='true'?code=>console.info('AGW9_TRACE '+code):()=>{};
  trace('preview_route');
  if(!authorization.startsWith('Bearer ')||authorization.length>16400||typeof env.EG_AGW9_POLICY_JSON!=='string'||env.EG_AGW9_POLICY_JSON.length>2048)return deny();
  const policy=JSON.parse(env.EG_AGW9_POLICY_JSON);if(!validClock(policy,clock())||env.EG_RELEASE_SHA!==policy.head||typeof env.EG_AGW14_PERMIT_JSON!=='string'||env.EG_AGW14_PERMIT_JSON.length>4096)return deny();
  const permit=JSON.parse(env.EG_AGW14_PERMIT_JSON);if(!validPilotControlPermit(permit,policy,clock()))return deny();
  const body=await boundedJSON(new Response(request.body),1024);
  const sorted=x=>Object.fromEntries(Object.keys(x).sort().map(k=>[k,x[k]]));
  const exactFence=digest(JSON.stringify(sorted({...permit,resources:sorted(permit.resources)})));
  if(!validBody(body)||body.attempt_id!==permit.attempt_id||body.generation!==permit.generation||body.fence!==exactFence)return deny();
  trace('request_parsed');
  if(typeof env.DB?.withSession!=='function'){trace('session_unavailable');return deny();}
  const db=env.DB.withSession('first-primary');trace('session_ready');
  // Only after verified JWT: a public unauthenticated request cannot force a D1 catalog scan.
  const ok=await admitPilotRunner(db,body,authorization.slice(7),policy,{clock,fetcher,storageReady:async()=>!!storageReady&&await storageReady()&&(await verifyControlSchema(db)).ok,trace});
  return ok?Response.json({admitted:true},{headers:{'Cache-Control':'no-store'}}):deny();
 }catch{return deny();}
}
