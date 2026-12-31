import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash,generateKeyPairSync,sign,randomUUID} from 'node:crypto';
import {privateFetch} from '../private.mjs';

const sha=b=>createHash('sha256').update(b).digest('hex');
const b64=x=>Buffer.from(x).toString('base64url');
const fields=['schema','operation','owner','store','release','sourceVersion','receiverVersion','registry','grant',
 'issuer','subject','audience','workerVersion','jti','nonce','fingerprint','state','epoch','observed_ms',
 'stop_changed_ms','signed_ms','grantIssuedMs','grantExpiresAtMs','requestDeadlineAtMs','observationKind',
 'scope','authority','dispatch','mayRetry'];
function fixture(){
 const keys=generateKeyPairSync('ed25519'),raw=keys.publicKey.export({format:'der',type:'spki'}).subarray(-32);
 const pin={owner:'1001',store:randomUUID(),release:'a'.repeat(40),sourceVersion:randomUUID(),
  registry:randomUUID(),grant:randomUUID(),accountId:'b'.repeat(32),workerId:'c'.repeat(32),
  receiverVersion:randomUUID(),expiresAtMs:Date.now()+60000,publicKey:b64(raw),fingerprint:sha(raw)};
 const version=randomUUID(),jti=randomUUID();
 const token=[b64('{"alg":"ES256"}'),b64(JSON.stringify({jti,version_id:version})),b64('fixture')].join('.');
 const audience='urn:eg:guard-stop-observer:read:v1:'+sha(JSON.stringify(['guard-stop-observer:read:v1',
  ...['owner','store','release','sourceVersion','registry','grant','accountId','workerId'].map(k=>pin[k])]));
 let calls=0,mode='ok';
 const env={EG_ENVIRONMENT:'preview',EG_PREVIEW_READY:'true',EG_AUTH_ENABLED:'true',EG_OWNER_GITHUB_ID:pin.owner,
  OAUTH_KV:{},GITHUB_CLIENT_ID:'fixture',GITHUB_CLIENT_SECRET:'fixture',
  DB:new Proxy({},{get(){throw Error('DB must not be used by the status tool');}}),
  EG_GLOBAL_STOP_STATUS_DEV:'true',EG_GLOBAL_STOP_STATUS_VERIFY_PIN:JSON.stringify(pin),
  CF_VERSION_METADATA:{id:version},STOP_READ_OIDC:{async getToken(){return token;}},
  STOP_OBSERVER:{async global_stop_status(t,nonce){
   calls++;assert.equal(t,token);
   const now=Date.now(),body={schema:'guard-stop-read-receipt/1',operation:'global_stop_status',
    owner:pin.owner,store:pin.store,release:pin.release,sourceVersion:pin.sourceVersion,
    receiverVersion:pin.receiverVersion,registry:pin.registry,grant:pin.grant,
    issuer:'https://oidc.cloudflare.com/accounts/'+pin.accountId,subject:'worker:'+pin.workerId,
    audience,workerVersion:version,jti,nonce:mode==='wrong-nonce'?randomUUID():nonce,fingerprint:pin.fingerprint,
    state:'STOP',epoch:3,observed_ms:now-1,stop_changed_ms:now-1000,signed_ms:now,
    grantIssuedMs:now-5000,grantExpiresAtMs:pin.expiresAtMs,requestDeadlineAtMs:now+5000,
    observationKind:'POINT_IN_TIME_DB_SNAPSHOT',scope:'OBSERVATION_NOT_PERMIT',
    authority:false,dispatch:false,mayRetry:false};
   if(mode==='revoked')return {state:'HOLD',authority:false,dispatch:false,mayRetry:false};
   if(mode==='wrong-issuer')body.issuer='https://untrusted.invalid';
   if(mode==='wrong-audience')body.audience='urn:wrong';
   if(mode==='wrong-version')body.workerVersion=randomUUID();
   if(mode==='stale'){body.observed_ms=now-5000;body.stop_changed_ms=now-6000;}
   if(mode==='allow')body.state='ALLOW';
   const signature=sign(null,Buffer.from(JSON.stringify(['guard:stop-read-receipt:v1',...fields.map(k=>body[k])])),keys.privateKey).toString('base64url');
   const out={state:body.state,epoch:body.epoch,observed_ms:body.observed_ms,stop_changed_ms:body.stop_changed_ms,
    observationKind:body.observationKind,scope:body.scope,authority:false,dispatch:false,mayRetry:false,receipt:{body,signature}};
   if(mode==='tamper')out.epoch=4;
   if(mode==='rotate')env.EG_GLOBAL_STOP_STATUS_VERIFY_PIN='{}';
   if(mode==='owner-rotate')env.EG_OWNER_GITHUB_ID='1002';
   return out;
  }}
 };
 const ctx={props:{userId:pin.owner},auth:{scope:['eg:read']}};
 const invoke=async(method,params,context=ctx,url='https://audit-oauth-e2e-20261125-execution-guard.19wolf-alone92.workers.dev/mcp-private')=>{
  const request=new Request(url,{method:'POST',
   headers:{'content-type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:1,method,params})});
  const response=await privateFetch(request,env,context);
  return {status:response.status,body:await response.json()};
 };
 const call=(args={},context=ctx)=>invoke('tools/call',{name:'global_stop_status',arguments:args},context);
 return {env,ctx,pin,invoke,call,calls:()=>calls,mode:m=>{mode=m;}};
}
const value=r=>JSON.parse(r.body.result.content[0].text);
test('read-only OAuth scope exposes and returns only a signed point-in-time observation',async()=>{
 const f=fixture(),list=await f.invoke('tools/list',{});
 const tool=list.body.result.tools.find(t=>t.name==='global_stop_status');
 assert.ok(tool);assert.equal(tool.annotations.readOnlyHint,true);
 assert.deepEqual(tool.securitySchemes,[{type:'oauth2',scopes:['eg:read']}]);
 const r=await f.call(),v=value(r);assert.equal(v.state,'STOP');assert.equal(v.epoch,3);
 assert.equal(v.authority,false);assert.equal(v.dispatch,false);assert.ok(v.receipt.signature);
 assert.equal(f.calls(),1);assert.equal(JSON.stringify(v).includes('fixture'),false);
});
test('owner, read scope and empty arguments are required before contacting the bridge',async()=>{
 const f=fixture();
 assert.equal((await f.call({}, {...f.ctx,auth:{scope:['eg:write']}})).status,403);
 assert.equal((await f.call({}, {...f.ctx,props:{userId:'1002'}})).status,403);
 assert.equal((await f.call({url:'https://example.invalid'})).body.error.code,-32602);
 assert.equal(f.calls(),0);
});
test('disabled and production configurations do not advertise or call the tool',async()=>{
 for(const patch of [{EG_GLOBAL_STOP_STATUS_DEV:'false'},{EG_ENVIRONMENT:'production'}]){
  const f=fixture();Object.assign(f.env,patch);
  const list=await f.invoke('tools/list',{});
  assert.equal(list.body.result.tools.some(t=>t.name==='global_stop_status'),false);
  assert.equal((await f.call()).body.error.code,-32602);assert.equal(f.calls(),0);
 }
});
test('tampering, nonce mismatch and configuration rotation fail closed without retry',async()=>{
 for(const mode of ['tamper','wrong-nonce','rotate','owner-rotate']){
  const f=fixture();f.mode(mode);const r=await f.call(),v=value(r);
  assert.equal(v.state,'HOLD',mode);assert.equal(r.body.result.isError,true);
  assert.equal(v.authority,false);assert.equal(f.calls(),1);
 }
});
test('expired, wrong-owner and malformed pins never obtain a token or call the bridge',async()=>{
 for(const mutate of [p=>({...p,expiresAtMs:Date.now()-1}),p=>({...p,owner:'1002'}),()=>({})]){
  const f=fixture();f.env.EG_GLOBAL_STOP_STATUS_VERIFY_PIN=JSON.stringify(mutate(f.pin));
  let tokens=0;f.env.STOP_READ_OIDC.getToken=async()=>{tokens++;throw Error('unexpected');};
  const r=await f.call();assert.equal(value(r).state,'HOLD');assert.equal(tokens,0);assert.equal(f.calls(),0);
 }
});

test('signed wrong identity, audience, version, stale or revoked observations hold',async()=>{
 for(const mode of ['wrong-issuer','wrong-audience','wrong-version','stale','revoked']){
  const f=fixture();f.mode(mode);const r=await f.call();
  assert.equal(value(r).state,'HOLD',mode);assert.equal(r.body.result.isError,true);assert.equal(f.calls(),1);
 }
});
test('ALLOW is a historical observation, never execution authority',async()=>{
 const f=fixture();f.mode('allow');const v=value(await f.call());
 assert.equal(v.state,'ALLOW');assert.equal(v.authority,false);assert.equal(v.dispatch,false);assert.equal(v.mayRetry,false);
});

test('wrong runtime token version, owner rotation before transport and noncanonical route never call bridge',async()=>{
 for(const mode of ['version','owner']){
  const f=fixture();
  f.env.STOP_READ_OIDC.getToken=async()=>{
   if(mode==='owner')f.env.EG_OWNER_GITHUB_ID='1002';
   return [b64('{"alg":"ES256"}'),b64(JSON.stringify({jti:randomUUID(),version_id:randomUUID()})),b64('fixture')].join('.');
  };
  assert.equal(value(await f.call()).state,'HOLD',mode);assert.equal(f.calls(),0);
 }
 const f=fixture(),r=await f.invoke('tools/call',{name:'global_stop_status',arguments:{}},f.ctx,'https://fixture.invalid/mcp-private');
 assert.equal(r.body.error.code,-32602);assert.equal(f.calls(),0);
});

test('noncanonical endpoint does not advertise the private status tool',async()=>{
 const f=fixture(),r=await f.invoke('tools/list',{},f.ctx,'https://fixture.invalid/mcp-private');
 assert.equal(r.body.result.tools.some(t=>t.name==='global_stop_status'),false);assert.equal(f.calls(),0);
});
