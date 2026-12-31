// Private, opt-in observation adapter. No URL, SQL, write, lease or dispatch
// capability is accepted from a tool caller. The host must separately bind a
// provider-authenticated private reader and pin its signed receipt.
import {validateStopReceiptPinDev,stopReceiptRequestDev,verifyStopReceiptDev} from './stop-status-receipt.mjs';
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const hold=()=>({state:'HOLD',authority:false,dispatch:false,mayRetry:false,scope:'OBSERVATION_NOT_PERMIT'});
export function globalStopStatusEnabledDev(env){
 return env?.EG_ENVIRONMENT==='preview'&&env.EG_PREVIEW_READY==='true'&&
  env.EG_GLOBAL_STOP_STATUS_DEV==='true'&&typeof env.EG_GLOBAL_STOP_STATUS_VERIFY_PIN==='string'&&
  typeof env.STOP_READ_OIDC?.getToken==='function'&&typeof env.STOP_OBSERVER?.global_stop_status==='function'&&
  typeof env.CF_VERSION_METADATA?.id==='string'&&uuid.test(env.CF_VERSION_METADATA.id);
}
export async function readGlobalStopStatusDev(env,owner){
 try{
  if(!globalStopStatusEnabledDev(env)||typeof owner!=='string')return hold();
  const pinText=env.EG_GLOBAL_STOP_STATUS_VERIFY_PIN,version=env.CF_VERSION_METADATA.id,
   oidc=env.STOP_READ_OIDC,reader=env.STOP_OBSERVER;
  if(pinText.length>4096)return hold();
  const pin=Object.freeze(JSON.parse(pinText)),deadline=Math.min(pin.expiresAtMs,Date.now()+10000);
  const fixed=()=>globalStopStatusEnabledDev(env)&&env.EG_OWNER_GITHUB_ID===owner&&env.EG_GLOBAL_STOP_STATUS_VERIFY_PIN===pinText&&
   env.CF_VERSION_METADATA.id===version&&env.STOP_READ_OIDC===oidc&&env.STOP_OBSERVER===reader&&
   Date.now()<deadline;
  if(pin.owner!==owner||env.EG_OWNER_GITHUB_ID!==owner||!await validateStopReceiptPinDev(pin)||!fixed())return hold();
  const nonce=crypto.randomUUID(),token=await oidc.getToken();
  const request=stopReceiptRequestDev(token);
  if(!request||request.workerVersion!==version||!fixed())return hold();
  const raw=await reader.global_stop_status(token,nonce);
  const r=structuredClone(raw);
  if(!fixed()||!r||!['STOP','ALLOW'].includes(r.state)||r.authority!==false||r.dispatch!==false||
   r.mayRetry!==false||r.scope!=='OBSERVATION_NOT_PERMIT'||r.observationKind!=='POINT_IN_TIME_DB_SNAPSHOT'||
   !Number.isSafeInteger(r.epoch)||r.epoch<1||!Number.isSafeInteger(r.observed_ms)||
   !Number.isSafeInteger(r.stop_changed_ms)||r.stop_changed_ms<1||r.stop_changed_ms>r.observed_ms||
   !await verifyStopReceiptDev({pin,token,nonce,receipt:r.receipt,requestDeadline:deadline,
    expectedWorkerVersion:version,outcome:r})||!fixed())return hold();
  return {state:r.state,epoch:r.epoch,observed_ms:r.observed_ms,stop_changed_ms:r.stop_changed_ms,
   observationKind:r.observationKind,scope:r.scope,authority:false,dispatch:false,mayRetry:false,receipt:r.receipt};
 }catch{return hold();}
}
