import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,verify} from 'node:crypto';
import {pilotMachinePreflight,PILOT_WORKFLOW_BLOB} from '../cloud-machine-pilot.mjs';
import {privateFetch} from '../private.mjs';
import {PREVIEW_HOST,HOST} from '../security.mjs';
const {privateKey,publicKey}=generateKeyPairSync('rsa',{modulusLength:2048});
const pem=privateKey.export({format:'pem',type:'pkcs8'}).toString();
const app={app_id:6042433,installation_id:188646393,private_key_pem:pem};
const owner='336868992',rid=1471469300,repo='19wolfalone92/Execution-Guard',api='https://api.github.com/repos/'+repo;
const branch='feature/administrative-gateway-agw1-20261202',head='a'.repeat(40),tree='b'.repeat(40),workflow='.github/workflows/cloud-machine-pilot.yml',perms={actions:'write',contents:'read',metadata:'read'};
const token='ghs_fixture_machine_token_never_real';
const fixture=({installation={},tokenFields={},bot={},catalog={},branchFields={},treeFields={},blobFields={},revokeStatus=204,failAt=null}={})=>{
 const requests=[];
 const f=async(url,opt)=>{
  requests.push([url,opt.method]);
  assert.equal(opt.redirect,'manual');
  assert.ok(!url.includes('/dispatches'));
  if(url===failAt)throw Error('fixture error '+token);
  const response=x=>Response.json(x);
  const install='https://api.github.com/app/installations/'+app.installation_id;
  if(url===install||url===install+'/access_tokens'){
   const [h,p,s]=opt.headers.Authorization.slice(7).split('.');
   assert.ok(verify('RSA-SHA256',Buffer.from(h+'.'+p),publicKey,Buffer.from(s,'base64url')));
   assert.equal(JSON.parse(Buffer.from(p,'base64url')).iss,String(app.app_id));
   if(url===install)return response({id:app.installation_id,app_id:app.app_id,account:{id:Number(owner)},repository_selection:'selected',suspended_at:null,app_slug:'fixture-pilot',permissions:perms,...installation});
   assert.equal(opt.method,'POST');assert.deepEqual(JSON.parse(opt.body),{repository_ids:[rid],permissions:perms});
   return Response.json({token,expires_at:new Date(Date.now()+180000).toISOString(),repository_selection:'selected',repositories:[{id:rid,full_name:repo}],permissions:perms,...tokenFields},{status:201});
  }
  if(url==='https://api.github.com/users/fixture-pilot%5Bbot%5D'){assert.equal(opt.headers.Authorization,undefined);return response({id:123456,type:'Bot',login:'fixture-pilot[bot]',...bot});}
  assert.equal(opt.headers.Authorization,'Bearer '+token);
  if(url==='https://api.github.com/installation/token'){assert.equal(opt.method,'DELETE');return new Response(null,{status:revokeStatus});}
  assert.equal(opt.method,'GET');
  if(url===api)return response({id:rid,full_name:repo,private:false,default_branch:'main'});
  if(url===api+'/actions/workflows/439493849')return response({id:439493849,path:workflow,state:'active',...catalog});
  if(url===api+'/branches/'+encodeURIComponent(branch))return response({name:branch,commit:{sha:head},...branchFields});
  if(url===api+'/git/commits/'+head)return response({sha:head,tree:{sha:tree},...treeFields});
  if([api+'/contents/'+workflow+'?ref=main',api+'/contents/'+workflow+'?ref='+head].includes(url))return response({type:'file',path:workflow,sha:PILOT_WORKFLOW_BLOB,...blobFields});
  assert.fail('unexpected URL '+url);
 };
 return {f,requests};
};
const safe=r=>{assert.equal(r.dispatches,0);assert.equal(r.permit_consumed,false);assert.equal(r.slot_reserved,false);assert.ok(!JSON.stringify(r).includes(token));assert.ok(!JSON.stringify(r).includes('PRIVATE KEY'));};
test('real RSA fixture, exact machine identity and catalog, no dispatch or DB, ephemeral token revoked',async()=>{
 const x=fixture();const r=await pilotMachinePreflight(app,head,{fetcher:x.f});safe(r);
 assert.equal(r.status,'VERIFIED');assert.equal(r.actor_id,'123456');assert.equal(r.tree,tree);assert.deepEqual(r.permissions,perms);assert.equal(r.credential_revoked,true);
 assert.equal(x.requests.filter(x=>x[1]==='POST').length,1);assert.equal(x.requests.filter(x=>x[1]==='DELETE').length,1);assert.equal(r.github_requests,10);
});
for(const [label,options] of Object.entries({extra_permission:{installation:{permissions:{...perms,administration:'read'}}},wrong_app:{installation:{app_id:1}},wrong_installation:{installation:{id:1}},human_actor:{bot:{id:Number(owner),type:'User'}},wrong_token_repo:{tokenFields:{repositories:[{id:1,full_name:'wrong/repo'}]}},wrong_catalog:{catalog:{state:'disabled_manually'}},wrong_branch:{branchFields:{commit:{sha:'c'.repeat(40)}}},wrong_tree:{treeFields:{tree:{sha:'wrong'}}},wrong_blob:{blobFields:{sha:'c'.repeat(40)}},transport:{failAt:api}}))test('fails closed: '+label,async()=>{
 const x=fixture(options),r=await pilotMachinePreflight(app,head,{fetcher:x.f});safe(r);assert.equal(r.status,'DENIED');assert.ok(x.requests.every(([u])=>!u.includes('/dispatches')));
});
test('wrong config or key never sends a request',async()=>{
 for(const a of [{...app,app_id:1},{...app,installation_id:168092424},{...app,private_key_pem:'-----BEGIN PRIVATE KEY-----broken'}]){const x=fixture(),r=await pilotMachinePreflight(a,head,{fetcher:x.f});safe(r);assert.equal(r.status,'DENIED');assert.equal(x.requests.length,0);}
});
test('revocation failure cannot report VERIFIED',async()=>{const x=fixture({revokeStatus:403}),r=await pilotMachinePreflight(app,head,{fetcher:x.f});safe(r);assert.equal(r.status,'REVOCATION_UNVERIFIED');});

test('valid-format issued token is revoked even when its repository or permissions are rejected',async()=>{
 for(const tokenFields of [{repositories:[{id:1,full_name:'wrong/repo'}]},{permissions:{...perms,administration:'read'}}]){
  const x=fixture({tokenFields}),r=await pilotMachinePreflight(app,head,{fetcher:x.f});safe(r);
  assert.equal(r.status,'DENIED');assert.equal(r.credential_revoked,true);
  assert.equal(x.requests.filter(([,method])=>method==='DELETE').length,1);
  assert.ok(!x.requests.some(([u])=>u===api));
 }
});
test('unrecognizable token or lost issuance acknowledgement remains denied and uncertain',async()=>{
 for(const options of [{tokenFields:{token:'invalid-token'}},{failAt:'https://api.github.com/app/installations/'+app.installation_id+'/access_tokens'}]){
  const x=fixture(options),r=await pilotMachinePreflight(app,head,{fetcher:x.f});safe(r);
  assert.equal(r.status,'DENIED');assert.equal(r.credential_revoked,false);assert.equal(r.issuance_uncertain,true);
  assert.ok(!x.requests.some(([u])=>u===api));
 }
});

const context={props:{userId:owner},auth:{scope:['eg:read','eg:write']}};
const req=(origin,method='tools/call',args={})=>new Request(origin+'/mcp-private',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:1,method,params:{name:'pilot_machine_preflight',arguments:args}})});
function environment(){let reads=0;return {env:{EG_ENVIRONMENT:'preview',EG_PREVIEW_READY:'true',EG_AUTH_ENABLED:'true',EG_OWNER_GITHUB_ID:owner,GITHUB_CLIENT_ID:'fixture-client',GITHUB_CLIENT_SECRET:'fixture-secret',EG_PREVIEW_TICK_SECRET:'x'.repeat(32),EG_AGW18_PREFLIGHT_ENABLED:'true',EG_RELEASE_SHA:head,EG_AGW14_APP_ID:String(app.app_id),EG_AGW14_INSTALLATION_ID:String(app.installation_id),EG_AGW14_APP_PRIVATE_KEY:pem,DB:{prepare(sql){assert.equal(sql,'SELECT value FROM eg_preview_identity WHERE id=1');reads++;return {first:async()=>({value:'execution-guard-preview-v1'})}}},OAUTH_KV:{get:async k=>{assert.equal(k,'eg:preview:identity');return 'execution-guard-preview-v1'}}},get reads(){return reads}};}
test('MCP owner route requires explicit Preview flag, exact origin, write scope and verified storage; never writes',async()=>{
 const e=environment(),x=fixture(),opts={machineFetcher:x.f};
 const wrongs=[[{...e.env,EG_ENVIRONMENT:'production'},HOST,context,{}],[{...e.env,EG_AGW18_PREFLIGHT_ENABLED:'false'},PREVIEW_HOST,context,{}],[e.env,HOST,context,{}],[e.env,PREVIEW_HOST,{props:{userId:'1'},auth:context.auth},{}],[e.env,PREVIEW_HOST,{props:context.props,auth:{scope:['eg:read']}},{}],[e.env,PREVIEW_HOST,context,{repo:'wrong'}],[{...e.env,OAUTH_KV:{get:async()=>null}},PREVIEW_HOST,context,{}]];
 for(const [env,origin,ctx,args] of wrongs){await privateFetch(req(origin,'tools/call',args),env,ctx,opts);assert.equal(x.requests.length,0);}
 const listed=await (await privateFetch(req(PREVIEW_HOST,'tools/list'),e.env,context,opts)).json();
 assert.ok(listed.result.tools.some(t=>t.name==='pilot_machine_preflight'));
 assert.equal(x.requests.length,0);
 const json=await (await privateFetch(req(PREVIEW_HOST),e.env,context,opts)).json();
 const r=JSON.parse(json.result.content[0].text);safe(r);assert.equal(r.status,'VERIFIED');assert.ok(e.reads>0);
});
