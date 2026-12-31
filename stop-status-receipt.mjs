// Read-only verifier derived from the V7 receipt protocol. No signing key or signing operation.
const ENC=new TextEncoder(),DEC=new TextDecoder('utf-8',{fatal:true});
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const hex=/^[a-f0-9]{64}$/;
const valid=(r,x)=>typeof x==='string'&&r.test(x);
const exact=(x,keys)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
const positive=x=>Number.isSafeInteger(x)&&x>0;
const b64=b=>btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
function bytes(s,max=256){
 if(typeof s!=='string'||s.length>Math.ceil(max*4/3)||!/^[A-Za-z0-9_-]+$/.test(s))return null;
 try{const a=Uint8Array.from(atob(s.replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0));return a.length<=max&&b64(a)===s?a:null;}catch{return null;}
}
const digest=async b=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',b)),v=>v.toString(16).padStart(2,'0')).join('');
const audKeys=['owner','store','release','sourceVersion','registry','grant','accountId','workerId'];
export const signedStopAudienceDev=async p=>'urn:eg:guard-stop-observer:read:v1:'+await digest(ENC.encode(JSON.stringify(['guard-stop-observer:read:v1',...audKeys.map(k=>p[k])])));
const pinKeys=[...audKeys,'receiverVersion','expiresAtMs','publicKey','fingerprint'];
const bodyKeys=['schema','operation','owner','store','release','sourceVersion','receiverVersion','registry','grant','issuer','subject','audience','workerVersion','jti','nonce','fingerprint','state','epoch','observed_ms','stop_changed_ms','signed_ms','grantIssuedMs','grantExpiresAtMs','requestDeadlineAtMs','observationKind','scope','authority','dispatch','mayRetry'];
const canonical=r=>ENC.encode(JSON.stringify(['guard:stop-read-receipt:v1',...bodyKeys.map(k=>r[k])]));
export function validStopReceiptNonceDev(nonce){return valid(uuid,nonce);}
// Caller uses the token only to bind the expected request identifiers. It does
// not trust these claims as authority; receiver verifies provider OIDC first.
export function stopReceiptRequestDev(token){
 try{
  if(typeof token!=='string'||token.length>8192||!/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(token))return null;
  const b=bytes(token.split('.')[1],6144),v=JSON.parse(DEC.decode(b));
  if(!valid(uuid,v.jti)||!valid(uuid,v.version_id))return null;
  return Object.freeze({jti:v.jti,workerVersion:v.version_id});
 }catch{return null;}
}
export async function validateStopReceiptPinDev(p){
 try{
  if(!exact(p,pinKeys)||!valid(/^[1-9][0-9]{0,19}$/,p.owner)||!valid(/^[a-f0-9]{40}$/,p.release)||
    !['store','sourceVersion','receiverVersion','registry','grant'].every(k=>valid(uuid,p[k]))||
    !['accountId','workerId'].every(k=>valid(/^[a-f0-9]{32}$/,p[k]))||!positive(p.expiresAtMs)||p.expiresAtMs<=Date.now()||p.expiresAtMs-Date.now()>3600000||!valid(hex,p.fingerprint))return false;
  const raw=bytes(p.publicKey,32);return !!raw&&raw.length===32&&await digest(raw)===p.fingerprint;
 }catch{return false;}
}
export async function verifyStopReceiptDev({pin,token,nonce,receipt,requestDeadline,expectedWorkerVersion,outcome}={}){
 try{
  // Copy the trust pin and response before any awaits; never accept returned
  // identity/key fields as the source of the expected values.
  const p=Object.freeze({...pin}),request=stopReceiptRequestDev(token);
  if(!request||request.workerVersion!==expectedWorkerVersion||!validStopReceiptNonceDev(nonce)||!positive(requestDeadline)||requestDeadline<=Date.now()||!exact(receipt,['body','signature'])||!exact(receipt.body,bodyKeys))return false;
  const r=Object.freeze({...receipt.body}),sig=bytes(receipt.signature,64),raw=bytes(p.publicKey,32);
  const result={state:outcome?.state,epoch:outcome?.epoch,observed_ms:outcome?.observed_ms,stop_changed_ms:outcome?.stop_changed_ms};
  if(!sig||sig.length!==64||!raw||!await validateStopReceiptPinDev(p))return false;
  const expectedAudience=await signedStopAudienceDev(p),now=Date.now();
  const checked=['owner','store','release','sourceVersion','receiverVersion','registry','grant','fingerprint'];
  if(!checked.every(k=>r[k]===p[k])||r.schema!=='guard-stop-read-receipt/1'||r.operation!=='global_stop_status'||
    r.issuer!=='https://oidc.cloudflare.com/accounts/'+p.accountId||r.subject!=='worker:'+p.workerId||r.audience!==expectedAudience||
    r.workerVersion!==request.workerVersion||r.jti!==request.jti||r.nonce!==nonce||r.grantExpiresAtMs!==p.expiresAtMs||
    r.observationKind!=='POINT_IN_TIME_DB_SNAPSHOT'||r.scope!=='OBSERVATION_NOT_PERMIT'||r.authority!==false||r.dispatch!==false||r.mayRetry!==false||
    !['STOP','ALLOW'].includes(r.state)||!positive(r.epoch)||!positive(r.observed_ms)||!positive(r.stop_changed_ms)||!positive(r.signed_ms)||
    !positive(r.grantIssuedMs)||!positive(r.requestDeadlineAtMs)||r.stop_changed_ms>r.observed_ms||r.observed_ms>r.signed_ms||r.signed_ms>now||
    now-r.observed_ms>2000||r.grantIssuedMs>r.observed_ms||r.grantExpiresAtMs-r.grantIssuedMs>3600000||r.observed_ms>=r.grantExpiresAtMs||
    r.signed_ms>=r.requestDeadlineAtMs||r.requestDeadlineAtMs>r.grantExpiresAtMs||r.requestDeadlineAtMs-r.observed_ms>30000||r.signed_ms>=requestDeadline||now>=requestDeadline||
    !Object.keys(result).every(k=>r[k]===result[k]))return false;
  const key=await crypto.subtle.importKey('raw',raw,{name:'Ed25519'},false,['verify']);
  const verified=await crypto.subtle.verify('Ed25519',key,sig,canonical(r)),finish=Date.now();
  return verified&&finish>=r.signed_ms&&finish<requestDeadline&&finish<p.expiresAtMs&&finish-r.observed_ms<=2000;
 }catch{return false;}
}
