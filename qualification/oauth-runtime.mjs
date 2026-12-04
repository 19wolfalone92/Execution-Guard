import assert from "node:assert/strict";
import { runInNewContext } from "node:vm";
import { createHash, generateKeyPairSync, verify as verifySignature } from "node:crypto";
import { readFileSync, readdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Miniflare, createFetchMock } from "miniflare";
import { OUTPUT_SCHEMAS, validOutput } from "../administrative-output.mjs";
import { mcpSuiteSource } from "../mcp-suite.mjs";

const config=JSON.parse(readFileSync("wrangler.jsonc","utf8"));
const script=readdirSync(".oauth-build").filter(x=>/\.(m?js)$/.test(x));
assert.equal(script.length,1,"Expected one bundled Worker entry point");
const preview=process.env.EG_TEST_PREVIEW==="1";
const adminTest=process.env.EG_TEST_ADMIN_GATEWAY==="1";
const outputTest=process.env.EG_TEST_OUTPUT_SCHEMAS==="1";
const preflightTest=process.env.EG_TEST_MACHINE_PREFLIGHT==="1";
const browserPreflight=process.env.EG_TEST_BROWSER_PREFLIGHT==="1";
assert.ok(!browserPreflight||preflightTest,"browser requires Preflight fixture");
const fixtureVersion="00000000-0000-4000-8000-000000000001";
assert.ok(!preflightTest||preview&&!adminTest&&!outputTest&&!process.env.EG_BASELINE_BUNDLE,"preflight requires isolated Preview fixture");
assert.ok(!outputTest||adminTest&&preview,"output qualification requires admin Preview");
const outputCoverage=new Map(),outputSamples=[],outputValidationMs=[];
assert.ok(!adminTest||preview,"admin qualification requires isolated Preview fixture");
const host=preview?"https://audit-oauth-e2e-20261125-execution-guard.19wolf-alone92.workers.dev":"https://execution-guard.19wolf-alone92.workers.dev";
const testTickSecret="qualification-only-test-secret-0123456789";
const resource=host+"/mcp-private";
const redirect="https://chatgpt.com/connector_platform_oauth_redirect";
const owner=preflightTest?"336868992":"123456";
const preflightKey=preflightTest?generateKeyPairSync("rsa",{modulusLength:2048}):null;
const upstreamToken="qualification-fake-github-token";
const mock=createFetchMock();
mock.disableNetConnect();
const candidatePath=".oauth-build/"+script[0];
const baselinePath=process.env.EG_BASELINE_BUNDLE;
const persistence=mkdtempSync(join(tmpdir(),"eg-migration-"));
const options=scriptPath=>({
  modules:true,scriptPath,kvPersist:join(persistence,"kv"),d1Persist:join(persistence,"d1"),
  // Installed workerd 4.x test binary supports dates through 2026-08-06.
  // This is a test-only cap; production Wrangler configuration is unchanged.
  compatibilityDate:config.compatibility_date>"2026-08-06"?"2026-08-06":config.compatibility_date,
  compatibilityFlags:config.compatibility_flags,
  bindings:{EG_AUTH_ENABLED:"true",EG_OWNER_GITHUB_ID:owner,GITHUB_CLIENT_ID:"qualification-client",GITHUB_CLIENT_SECRET:"qualification-secret",...(preview?{EG_ENVIRONMENT:"preview",EG_PREVIEW_READY:"true",EG_PREVIEW_TICK_SECRET:testTickSecret,EG_PREVIEW_BROWSER_QUALIFICATION:"true",...(adminTest?{EG_ADMIN_GATEWAY_ENABLED:"true"}:{}),...(outputTest?{EG_OUTPUT_SCHEMAS_ENABLED:"true"}:{}),...(preflightTest?{EG_AGW18_PREFLIGHT_ENABLED:"true",CF_VERSION_METADATA:{id:fixtureVersion},EG_AGW14_APP_ID:"6042433",EG_AGW14_INSTALLATION_ID:"188646393",EG_AGW14_APP_PRIVATE_KEY:preflightKey.privateKey.export({format:"pem",type:"pkcs8"}).toString()}:{}),EG_RELEASE_SHA:"b".repeat(40)}:{})},
  kvNamespaces:["OAUTH_KV"],d1Databases:["DB"],fetchMock:mock,cf:false
});
let mf=new Miniflare(options(baselinePath||candidatePath));
async function switchWorker(path){await mf.dispose();mf=new Miniflare(options(path));await mf.ready;}
const testDb=await mf.getD1Database("DB");
await testDb.exec(readFileSync("probe.sql","utf8"));
if(preview){
  await testDb.exec("CREATE TABLE eg_preview_identity(id INTEGER PRIMARY KEY,value TEXT NOT NULL);");
  await testDb.exec("INSERT INTO eg_preview_identity(id,value) VALUES(1,'execution-guard-preview-v1');");
  await (await mf.getKVNamespace("OAUTH_KV")).put("eg:preview:identity","execution-guard-preview-v1");
}
let checks=0;
function ok(condition,label){assert.ok(condition,label);checks++;console.log("PASS "+label);}
const sha=v=>createHash("sha256").update(v).digest("base64url");
const form=v=>new URLSearchParams(v).toString();
function call(path,opts={}){return mf.dispatchFetch(new URL(path,host).href,{...opts,redirect:"manual"});}
function cookies(response,jar=new Map()){
  const all=response.headers.getSetCookie?.()??(response.headers.get("set-cookie")||"").split(/,(?=\s*[^;,=]+=[^;,]*)/);
  for(const c of all){if(!c)continue;const pair=c.split(";")[0],index=pair.indexOf("=");if(index<0)continue;const k=pair.slice(0,index).trim(),v=pair.slice(index+1);if(v)jar.set(k,v);else jar.delete(k);}
  return jar;
}
const cookieHeader=jar=>Array.from(jar,([k,v])=>k+"="+v).join("; ");
async function json(response){const body=await response.text();assert.match(response.headers.get("Content-Type")||"",/json/i,"Expected JSON, status "+response.status);return JSON.parse(body);}
async function tick(){
  if(preview){const r=await call("/qualification/tick",{method:"POST",headers:{Authorization:"Bearer "+testTickSecret}});assert.equal(r.status,200,await r.clone().text());}
  else await (await mf.getWorker()).scheduled({cron:"*/5 * * * *"});
}
async function provision(){
  await tick();
  for(let i=0;i<50;i++){const r=await call("/oauth/client-info");const b=await json(r);if(b.status==="ready"){ok(r.status===200&&b.redirect_uri===redirect&&b.token_endpoint_auth_method==="none"&&typeof b.client_id==="string","registered public client");return b.client_id;}await new Promise(resolve=>setTimeout(resolve,100));}
  assert.fail("Scheduled provisioning did not produce a client");
}
let clientId;
const verifier="A".repeat(64);
function authorizationURL(scope="eg:read eg:write",changes={}){
  return "/authorize?"+form({response_type:"code",client_id:clientId,redirect_uri:redirect,scope,resource,state:"test-chatgpt-state",code_challenge:sha(verifier),code_challenge_method:"S256",...changes});
}
async function begin(scope){
  const r=await call(authorizationURL(scope));
  assert.equal(r.status,200,await r.clone().text());
  const html=await r.text();const handle=html.match(/name="handle" value="([^"]+)"/)?.[1];assert.ok(handle,"consent handle");
  return {jar:cookies(r),handle};
}
async function approve(scope){
  const {jar,handle}=await begin(scope);
  const r=await call("/authorize",{method:"POST",headers:{"Content-Type":"application/x-www-form-urlencoded",Cookie:cookieHeader(jar)},body:form({decision:"approve",handle})});
  assert.equal(r.status,303,await r.clone().text());cookies(r,jar);
  const target=new URL(r.headers.get("Location"));
  assert.equal(target.origin,"https://github.com");
  assert.equal(target.pathname,"/login/oauth/authorize");
  assert.equal(target.searchParams.get("redirect_uri"),host+"/callback");
  assert.equal(target.searchParams.get("code_challenge_method"),"S256");
  assert.ok(target.searchParams.get("code_challenge"));
  return {jar,state:target.searchParams.get("state")};
}
function fakeGitHub(id,status=200){
  mock.get("https://github.com").intercept({path:"/login/oauth/access_token",method:"POST"}).reply(200,JSON.stringify({access_token:upstreamToken,token_type:"bearer"}),{headers:{"content-type":"application/json"}});
  mock.get("https://api.github.com").intercept({path:"/user",method:"GET",headers:{authorization:"Bearer "+upstreamToken}}).reply(status,JSON.stringify({id}),{headers:{"content-type":"application/json"}});
}
function callback(flow,withCookie=true){return call("/callback?"+form({state:flow.state,code:"qualification-code"}),{headers:withCookie?{Cookie:cookieHeader(flow.jar)}:{}});}
async function issue(scope){
  const flow=await approve(scope);fakeGitHub(Number(owner));
  const r=await callback(flow);assert.equal(r.status,302,await r.clone().text());
  const u=new URL(r.headers.get("Location"));assert.equal(u.origin+u.pathname,redirect);
  assert.equal(u.searchParams.get("state"),"test-chatgpt-state");
  assert.equal(u.searchParams.get("iss"),host);
  const code=u.searchParams.get("code");assert.ok(code);
  return {code,flow};
}
function tokenRequest(params){return call("/oauth/token",{method:"POST",headers:{"Content-Type":"application/x-www-form-urlencoded",Accept:"application/json"},body:form(params)});}
function exchange(code,proof=verifier){return tokenRequest({grant_type:"authorization_code",client_id:clientId,code,redirect_uri:redirect,code_verifier:proof,resource});}
let rpcId=0;
async function rpc(access,method,params={}){
  const r=await call("/mcp-private",{method:"POST",headers:{Authorization:"Bearer "+access,"Content-Type":"application/json",Accept:"application/json, text/event-stream","MCP-Protocol-Version":"2025-11-25"},body:JSON.stringify({jsonrpc:"2.0",id:++rpcId,method,params})});
  assert.equal(r.status,200,await r.clone().text());
  const b=await json(r);assert.equal(b.jsonrpc,"2.0");assert.equal(b.id,rpcId);assert.ok(!b.error,JSON.stringify(b.error));return b.result;
}
async function tool(access,name,args={}){
 const result=await rpc(access,"tools/call",{name,arguments:args});
 if(outputTest){
  if(result.isError){assert.equal(result.structuredContent,undefined);assert.ok(!result.content[0].text.includes('"output_contract_violation"'),name+" contract violation");}
  else{const parsed=JSON.parse(result.content[0].text);assert.deepEqual(result.structuredContent,parsed,name+" wire equality");const before=performance.now();assert.ok(validOutput(name,parsed),name+" output validation");outputValidationMs.push(performance.now()-before);outputSamples.push({name,value:parsed});outputCoverage.set(name,(outputCoverage.get(name)||0)+1);}
 }
 return result;
}
const value=r=>JSON.parse(r.content[0].text);
try{
  const deniedTick=await call("/qualification/tick",{method:"POST"});
  ok(deniedTick.status===(preview?403:404),"qualification tick denied without separate secret or outside Preview");
  const meta=await json(await call("/.well-known/oauth-authorization-server"));
  ok(meta.issuer===host&&meta.authorization_endpoint===host+"/authorize"&&meta.token_endpoint===host+"/oauth/token"&&meta.authorization_response_iss_parameter_supported===true&&meta.code_challenge_methods_supported.includes("S256")&&meta.token_endpoint_auth_methods_supported.includes("none"),"authorization metadata, issuer and S256");
  const resMeta=await json(await call("/.well-known/oauth-protected-resource/mcp-private"));
  ok(resMeta.resource===resource&&resMeta.authorization_servers.includes(host),"protected resource audience");
  const unauthorized=await call("/mcp-private",{method:"POST",headers:{"Content-Type":"application/json"},body:'{"jsonrpc":"2.0","id":1,"method":"tools/list"}'});
  ok(unauthorized.status===401&&/resource_metadata=/.test(unauthorized.headers.get("WWW-Authenticate")||""),"unauthenticated MCP discovery challenge");
  clientId=await provision();
  if(preview){
    const page=await call("/qualification/oauth");ok(page.status===200,"isolated browser qualification page available");
    const html=await page.text();const browserId=html.match(/name="client-id" content="([^"]+)"/)?.[1];ok(!!browserId&&browserId!==clientId,"separate fixed-return public qualification client");
    const consent=await call(authorizationURL(undefined,{client_id:browserId,redirect_uri:host+"/qualification/oauth/return"}));ok(consent.status===200,"browser qualification client accepts exact redirect");
    const bad=await call(authorizationURL(undefined,{client_id:browserId,redirect_uri:"https://example.invalid/callback"}));ok(bad.status>=400,"browser qualification rejects wrong redirect");
  }
  const unknown=await call(authorizationURL(undefined,{client_id:"unapproved"}));ok(unknown.status===403,"unknown client rejected");
  const unsafe=await call(authorizationURL(undefined,{redirect_uri:"https://example.invalid/callback"}));ok(unsafe.status>=400,"unregistered redirect rejected");
  const noPkce=await call(authorizationURL(undefined,{code_challenge:"",code_challenge_method:""}));ok(noPkce.status>=400||new URL(noPkce.headers.get("Location")||host).searchParams.has("error"),"missing PKCE rejected");
  const denied=await begin();const deny=await call("/authorize",{method:"POST",headers:{"Content-Type":"application/x-www-form-urlencoded",Cookie:cookieHeader(denied.jar)},body:form({decision:"deny",handle:denied.handle})});
  const denyUrl=new URL(deny.headers.get("Location"));ok(deny.status===302&&denyUrl.origin+denyUrl.pathname===redirect&&denyUrl.searchParams.get("error")==="access_denied"&&denyUrl.searchParams.get("iss")===host,"consent denial returns valid OAuth error");
  const wrong=await approve();fakeGitHub(999999);const forbidden=await callback(wrong);
  ok(forbidden.status===403&&(await forbidden.text()).includes("owner_required"),"non-owner cannot receive authorization code");
  const noCookie=await approve();const rejected=await callback(noCookie,false);
  ok(rejected.status===400&&(await rejected.text()).includes("browser_cookie_missing"),"callback without session cookie rejected");
  const {code,flow}=await issue();ok(true,"real library issues authorization code after owner verification");
  const replayCallback=await callback(flow);ok(replayCallback.status===400,"consumed upstream transaction cannot replay");
  const bad=await exchange(code,"B".repeat(64));ok(bad.status>=400,"incorrect PKCE verifier rejected");
  const tokenResponse=await exchange(code);assert.equal(tokenResponse.status,200,await tokenResponse.clone().text());const tokens=await json(tokenResponse);
  ok(typeof tokens.access_token==="string"&&typeof tokens.refresh_token==="string"&&tokens.token_type.toLowerCase()==="bearer","authorization code exchanged for MCP tokens");
  const refreshResponse=await tokenRequest({grant_type:"refresh_token",client_id:clientId,refresh_token:tokens.refresh_token,resource});
  assert.equal(refreshResponse.status,200,await refreshResponse.clone().text());
  const refreshedTokens=await json(refreshResponse);
  ok(typeof refreshedTokens.access_token==="string"&&refreshedTokens.token_type.toLowerCase()==="bearer","refresh token grant issues a new MCP access token");
  const invalidRefresh=await tokenRequest({grant_type:"refresh_token",client_id:clientId,refresh_token:"invalid-refresh-token",resource});
  ok(invalidRefresh.status>=400,"invalid refresh token rejected");
  const refreshedWho=value(await tool(refreshedTokens.access_token,"whoami"));
  ok(refreshedWho.authenticated&&refreshedWho.owner_verified,"refreshed access token is accepted by protected MCP");
  const init=await rpc(tokens.access_token,"initialize",{protocolVersion:"2025-11-25",capabilities:{},clientInfo:{name:"qualification",version:"1"}});
  ok(init.serverInfo.name==="execution-guard-private"&&init.protocolVersion==="2025-11-25","MCP initialize");
  const notification=await call("/mcp-private",{method:"POST",headers:{Authorization:"Bearer "+tokens.access_token,"Content-Type":"application/json"},body:JSON.stringify({jsonrpc:"2.0",method:"notifications/initialized"})});ok(notification.status===202,"MCP initialized notification");
  const legacyTools=await rpc(tokens.access_token,"tools/list");ok(["whoami","checkpoint_get","checkpoint_put","task_submit","task_status","task_cancel"].every(x=>legacyTools.tools.some(t=>t.name===x)),"legacy MCP tools discovered");
  const latestInit=await rpc(tokens.access_token,"initialize",{protocolVersion:"2026-07-28",capabilities:{},clientInfo:{name:"qualification-latest",version:"1"}});ok(latestInit.protocolVersion==="2026-07-28","latest supported MCP protocol version");
  const who=value(await tool(tokens.access_token,"whoami"));ok(who.authenticated&&who.owner_verified&&who.scopes.includes("eg:write"),"authenticated owner and scope");

  if(preflightTest){
    const machineName="pilot_machine_preflight";
    const rid=1471469300,repo="19wolfalone92/Execution-Guard",head="b".repeat(40),tree="c".repeat(40);
    const branch="feature/administrative-gateway-agw1-20261202",workflow=".github/workflows/cloud-machine-pilot.yml";
    const token="ghs_workerd_fixture_token_never_real",permissions={actions:"write",contents:"read",metadata:"read"};
    const before=(await testDb.prepare("SELECT type,name,sql FROM sqlite_master ORDER BY name").all()).results;
    ok(legacyTools.tools.some(x=>x.name===machineName),"preflight discovered through real OAuth MCP");
    const readFlow=await issue("eg:read");const readTokens=await json(await exchange(readFlow.code));
    const readDenied=await tool(readTokens.access_token,machineName);
    ok(readDenied.isError===true,"read-only OAuth grant cannot mint a machine token");
    const anonymous=await call("/mcp-private",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({jsonrpc:"2.0",id:9,method:"tools/call",params:{name:machineName,arguments:{}}})});
    ok(anonymous.status===401,"anonymous preflight denied");
    const gh=mock.get("https://api.github.com"),api="/repos/"+repo,installation="/app/installations/188646393";
    let signed=0;
    const jwtMatcher=v=>{try{const [h,p,s]=v.slice(7).split(".");const valid=v.startsWith("Bearer ")&&verifySignature("RSA-SHA256",Buffer.from(h+"."+p),preflightKey.publicKey,Buffer.from(s,"base64url"))&&JSON.parse(Buffer.from(p,"base64url")).iss==="6042433";if(valid)signed++;return valid;}catch{return false;}};
    const reply=(path,body,{method="GET",headers={},status=200}={})=>gh.intercept({path,method,headers}).reply(status,body===null?"":JSON.stringify(body),{headers:{"content-type":"application/json"}});
    reply(installation,{id:188646393,app_id:6042433,account:{id:Number(owner)},repository_selection:"selected",suspended_at:null,app_slug:"fixture-pilot",permissions},{headers:{authorization:jwtMatcher}});
    reply("/users/fixture-pilot%5Bbot%5D",{id:123456,type:"Bot",login:"fixture-pilot[bot]"});
    gh.intercept({path:installation+"/access_tokens",method:"POST",headers:{authorization:jwtMatcher}}).reply(201,JSON.stringify({token,expires_at:new Date(Date.now()+180000).toISOString(),repository_selection:"selected",repositories:[{id:rid,full_name:repo}],permissions}),{headers:{"content-type":"application/json"}});
    const h={authorization:"Bearer "+token};
    reply(api,{id:rid,full_name:repo,private:false,default_branch:"main"},{headers:h});
    reply(api+"/actions/workflows/439493849",{id:439493849,path:workflow,state:"active"},{headers:h});
    reply(api+"/branches/"+encodeURIComponent(branch),{name:branch,commit:{sha:head}},{headers:h});
    reply(api+"/git/commits/"+head,{sha:head,tree:{sha:tree}},{headers:h});
    for(const ref of ["main",head])reply(api+"/contents/"+workflow+"?ref="+ref,{type:"file",path:workflow,sha:"309897dc9033bf0a1e11a9ef8d0fb8aa8c7d1503"},{headers:h});
    reply("/installation/token",null,{method:"DELETE",headers:h,status:204});
    // A new grant for the same client can supersede an earlier grant.
    const started=performance.now();
    let response,r;
    if(browserPreflight){
      const page=await call("/qualification/oauth");assert.equal(page.status,200);
      const html=await page.text(),browserId=html.match(/name="client-id" content="([^"]+)"/)?.[1];
      assert.ok(browserId&&html.includes('id="preflight"'));
      const scriptResponse=await call("/qualification/oauth.js");assert.equal(scriptResponse.status,200);
      const scriptText=await scriptResponse.text();
      const nodes=Object.fromEntries(["status","result","start","preflight"].map(k=>[k,{textContent:"",disabled:false}]));
      const storage=new Map(),sessionStorage={getItem:k=>storage.get(k)||null,setItem:(k,v)=>storage.set(k,v),removeItem:k=>storage.delete(k)};
      const location={origin:host,pathname:"/qualification/oauth",search:"",assign(path){this.next=path;}};
      let preflightCalls=0,versionCalls=0;
      const browserFetch=async(path,opt={})=>{
        if(path==="/qualification/version")versionCalls++;
        if(path==="/mcp-private"&&JSON.parse(opt.body).params?.name===machineName)preflightCalls++;
        // Request bodies, OAuth responses and cookies go through actual workerd.
        const options={...opt};delete options.signal;delete options.cache;
        return call(path,options);
      };
      const executeScript=()=>runInNewContext(scriptText,{document:{getElementById:k=>nodes[k],querySelector:q=>({content:q.includes("preflight-head")?head:browserId})},location,history:{replaceState(){location.search="";}},sessionStorage,fetch:browserFetch,URLSearchParams,crypto,TextEncoder,AbortSignal,btoa,setTimeout,console});
      executeScript();assert.equal(typeof nodes.preflight.onclick,"function");nodes.preflight.onclick();
      for(let i=0;i<100&&!location.next;i++)await new Promise(r=>setTimeout(r,10));
      assert.ok(location.next);const consent=await call(location.next);assert.equal(consent.status,200);
      const handle=(await consent.text()).match(/name="handle" value="([^"]+)"/)?.[1];assert.ok(handle);
      const jar=cookies(consent);const approval=await call("/authorize",{method:"POST",headers:{"Content-Type":"application/x-www-form-urlencoded",Cookie:cookieHeader(jar)},body:form({decision:"approve",handle})});
      assert.equal(approval.status,303);cookies(approval,jar);
      const target=new URL(approval.headers.get("Location"));assert.equal(target.origin,"https://github.com");
      fakeGitHub(Number(owner));const returned=await callback({jar,state:target.searchParams.get("state")});assert.equal(returned.status,302);
      const ret=new URL(returned.headers.get("Location"));assert.equal(ret.origin+ret.pathname,host+"/qualification/oauth/return");
      location.pathname=ret.pathname;location.search=ret.search;delete location.next;
      executeScript();for(let i=0;i<1000&&!nodes.result.textContent&&!nodes.status.textContent.includes("остановлена");i++)await new Promise(r=>setTimeout(r,10));
      assert.ok(nodes.result.textContent,"browser receipt missing: "+nodes.status.textContent);
      r=JSON.parse(nodes.result.textContent);response={isError:r.status!=="VERIFIED",content:[{text:nodes.result.textContent}]};
      ok(r.oauth_grant_revoked===true,"browser OAuth grant revoked through real workerd");
      ok(preflightCalls===1&&versionCalls===2&&r.machine_call_started&&r.machine_response_received&&!r.manual_reconcile_required,"explicit browser action calls Preflight once with release pin");
      ok(!storage.has("eg-q-state")&&!location.search,"browser callback clears OAuth state and URL");
    }else{
      const writeFlow=await issue("eg:read eg:write");const writeTokens=await json(await exchange(writeFlow.code));
      response=await tool(writeTokens.access_token,machineName);r=value(response);
    }
    const elapsed=performance.now()-started;
    console.log('AGW18_PREFLIGHT_TRACE '+JSON.stringify({status:r.status,stage:r.stage,github_requests:r.github_requests,signed,revoked:r.credential_revoked,isError:response.isError}));
    ok(!response.isError&&r.status==="VERIFIED"&&r.tree===tree&&r.actor_id==="123456","workerd executes exact RSA-backed preflight through real OAuth gate");
    ok(signed>=2,"workerd-generated JWT signature independently verified");
    ok(r.credential_revoked&&r.github_requests===10&&r.dispatches===0&&!r.slot_reserved&&!r.permit_consumed,"bounded installation token issue and revoke; no dispatch or permit");
    ok(!JSON.stringify(response).includes(token)&&!JSON.stringify(response).includes("PRIVATE KEY"),"no credentials in MCP response");
    const after=(await testDb.prepare("SELECT type,name,sql FROM sqlite_master ORDER BY name").all()).results;
    ok(JSON.stringify(before)===JSON.stringify(after),"preflight creates no D1 schema or control ledger");
    console.log("AGW18_WORKERD_PREFLIGHT_PASS=8; fixture GitHub only; wall_ms="+elapsed.toFixed(3));
  } else {

  const tickRequest=access=>call("/mcp-private",{method:"POST",headers:{"Content-Type":"application/json",...(access?{Authorization:"Bearer "+access}:{})},body:JSON.stringify({jsonrpc:"2.0",id:1009,method:"qualification/tick",params:{proof_project:"eg-qualification-browser-00000000-0000-4000-8000-000000000001-p"}})});
  ok((await tickRequest(null)).status===401,"owner qualification tick rejects no token");
  const noSession=await json(await tickRequest(tokens.access_token));ok(!!noSession.error,"owner qualification tick rejects missing session or production");
  if(preview){
    const project="eg-qualification-browser-00000000-0000-4000-8000-000000000001",proof_project=project+"-p";
    ok(value(await tool(tokens.access_token,"project_create",{project,record:{goal:"Owner tick fixture"}})).status==="created","owner tick project created");
    const w=value(await tool(tokens.access_token,"workflow_create",{project,name:"owner tick test",idempotency_key:"owner-tick-test",steps:[{key:"health",operation:"health_probe",input:{}}]}));
    ok(w.status==="created","owner tick fixture created");const ref={project,workflow_id:w.workflow_id};
    ok(value(await tool(tokens.access_token,"workflow_start",ref)).status==="started","owner tick fixture queued");
    const proof={project,proof_project,sha:"b".repeat(40),state:"QUEUED",owner_verified:true,workflow_id:w.workflow_id,control_id:w.workflow_id};
    ok(value(await tool(tokens.access_token,"checkpoint_put",{project:proof_project,expected_revision:0,value:JSON.stringify(proof)})).status==="saved","owner tick session persisted");
    const progressed=await json(await tickRequest(tokens.access_token));ok(progressed.result?.environment==="preview"&&progressed.result.executed===1,"owner-scoped bounded tick executes existing scheduler");
    ok(value(await tool(tokens.access_token,"workflow_status",ref)).workflow.state==="SUCCEEDED","owner tick workflow persisted");
  }
  const saved=value(await tool(tokens.access_token,"checkpoint_put",{project:"qualification",expected_revision:0,value:"proof"}));ok(saved.status==="saved"&&saved.revision===1,"D1 checkpoint write");
  const got=value(await tool(tokens.access_token,"checkpoint_get",{project:"qualification"}));ok(got.found&&got.value==="proof"&&got.revision===1,"D1 checkpoint readback");
  const conflict=await tool(tokens.access_token,"checkpoint_put",{project:"qualification",expected_revision:0,value:"wrong"});ok(conflict.isError&&value(conflict).status==="conflict","checkpoint revision conflict rejected");
  const queued=value(await tool(tokens.access_token,"task_submit",{project:"qualification",idempotency_key:"qualification1",kind:"sha256_verify",payload:{text:"proof",expected_sha256:createHash("sha256").update("proof").digest("hex")}}));
  ok(queued.state==="queued","durable task submitted");
  await tick();
  let final;
  for(let i=0;i<50;i++){final=value(await tool(tokens.access_token,"task_status",{project:"qualification",task_id:queued.task_id}));if(final.state==="succeeded")break;await new Promise(resolve=>setTimeout(resolve,100));}
ok(final.state==="succeeded"&&final.result.verified===true,"scheduled task completed and result verified");
  if(baselinePath){
    ok(init.serverInfo.version==="0.5.0","migration starts on exact 0.5.0 baseline bundle");
    await switchWorker(candidatePath);
    const upgraded=await rpc(tokens.access_token,"initialize",{protocolVersion:"2025-11-25",capabilities:{},clientInfo:{name:"migration",version:"1"}});
    ok(upgraded.serverInfo.version==="0.6.0","candidate loaded after real workerd restart");
    const preserved=value(await tool(tokens.access_token,"checkpoint_get",{project:"qualification"}));
    ok(preserved.found&&preserved.value==="proof"&&preserved.revision===1,"legacy checkpoint and OAuth session survive upgrade");
    const oldTask=value(await tool(tokens.access_token,"task_status",{project:"qualification",task_id:queued.task_id}));
    ok(oldTask.state==="succeeded"&&oldTask.result.verified===true,"legacy task survives upgrade");
  }
  const tools=await rpc(tokens.access_token,"tools/list");ok(["whoami","checkpoint_get","checkpoint_put","task_submit","task_status","task_cancel","project_create","project_get","project_update","project_history","project_resume","workflow_create","workflow_start","workflow_status","workflow_pause","workflow_resume","workflow_cancel","workflow_retry","workflow_dependencies_get","task_evidence_get","github_repository_status","github_commit_status","github_workflow_status","execution_audit","execution_finalize","system_health"].every(x=>tools.tools.some(t=>t.name===x)),"MCP private tools discovered");

  const projectCreated=value(await tool(tokens.access_token,"project_create",{project:"workflow-qualification",record:{goal:"Exercise project memory and DAG orchestration in workerd",rules:["Owner-scoped","No secrets"],repository:{owner:"octo",repo:"repo"},stage:"initial"}}));
  ok(projectCreated.status==="created"&&projectCreated.revision===1,"structured project memory created");
  const projectRead=value(await tool(tokens.access_token,"project_get",{project:"workflow-qualification"}));
  ok(projectRead.found&&projectRead.revision===1&&projectRead.record.goal.includes("DAG"),"structured project memory readback");
  const projectUpdated=value(await tool(tokens.access_token,"project_update",{project:"workflow-qualification",expected_revision:1,patch:{stage:"workerd-qualified"}}));
  ok(projectUpdated.status==="saved"&&projectUpdated.revision===2,"optimistic project revision update");
  const projectHistory=value(await tool(tokens.access_token,"project_history",{project:"workflow-qualification",limit:10}));
  ok(projectHistory.history.length===2&&projectHistory.history[0].revision===2,"project revision history persisted");
  const projectResume=value(await tool(tokens.access_token,"project_resume",{project:"workflow-qualification"}));
  ok(projectResume.resume_ready&&projectResume.reconcile_required,"project resume marks external reconciliation");
  const workflowArgs={project:"workflow-qualification",name:"workerd DAG",idempotency_key:"workerd-dag-2026",steps:[
    {key:"health",operation:"health_probe",input:{}},
    {key:"hash",operation:"sha256_verify",input:{text:"proof",expected_sha256:createHash("sha256").update("proof").digest("hex")},depends_on:["health"]}
  ]};
  const createdWorkflow=value(await tool(tokens.access_token,"workflow_create",workflowArgs));
  ok(createdWorkflow.status==="created"&&createdWorkflow.state==="CREATED","DAG workflow created");
  const duplicateWorkflow=value(await tool(tokens.access_token,"workflow_create",workflowArgs));
  ok(duplicateWorkflow.status==="existing"&&duplicateWorkflow.deduplicated&&duplicateWorkflow.workflow_id===createdWorkflow.workflow_id,"workflow creation idempotency");
  const conflictingWorkflow=await tool(tokens.access_token,"workflow_create",{...workflowArgs,name:"different definition"});
  ok(conflictingWorkflow.isError&&value(conflictingWorkflow).error==="idempotency_conflict","workflow idempotency key cannot bind a different definition");
  const graph=value(await tool(tokens.access_token,"workflow_dependencies_get",{project:"workflow-qualification",workflow_id:createdWorkflow.workflow_id}));
  ok(graph.dependencies.find(x=>x.key==="health").dependents.includes("hash"),"workflow dependency graph readback");
  const startedWorkflow=value(await tool(tokens.access_token,"workflow_start",{project:"workflow-qualification",workflow_id:createdWorkflow.workflow_id}));
  ok(startedWorkflow.status==="started","workflow start transition");
  await tick();
  let workflowState;
  for(let i=0;i<50;i++){
    workflowState=value(await tool(tokens.access_token,"workflow_status",{project:"workflow-qualification",workflow_id:createdWorkflow.workflow_id}));
    if(workflowState.workflow?.state==="SUCCEEDED")break;
    await new Promise(resolve=>setTimeout(resolve,100));
    await tick();
  }
  console.log("WORKFLOW DIAGNOSTIC "+JSON.stringify(workflowState));
  ok(workflowState.workflow.state==="SUCCEEDED"&&workflowState.steps.every(x=>x.state==="SUCCEEDED"),"DAG dependencies executed by actual scheduled Worker");
  const wfRef={project:"workflow-qualification",workflow_id:createdWorkflow.workflow_id};
  const deps=value(await tool(tokens.access_token,"workflow_dependencies_get",wfRef));
  ok(deps.dependencies.some(x=>x.key==="hash"&&x.depends_on.includes("health")),"workflow dependency graph read through MCP");
  const cancellable=value(await tool(tokens.access_token,"task_submit",{project:"qualification",idempotency_key:"qualification-cancel",kind:"health_probe",payload:{}}));
  ok(value(await tool(tokens.access_token,"task_cancel",{project:"qualification",task_id:cancellable.task_id})).state==="cancelled","queued diagnostic task cancelled through MCP");
  const temporary=value(await tool(tokens.access_token,"workflow_create",{project:"workflow-qualification",name:"control qualification",idempotency_key:"control-qualification",steps:[{key:"bad",operation:"sha256_verify",input:{text:"not matching",expected_sha256:"0".repeat(64)}}]}));
  const tempRef={project:"workflow-qualification",workflow_id:temporary.workflow_id};
  ok(value(await tool(tokens.access_token,"workflow_start",tempRef)).status==="started","control workflow started");
  ok(value(await tool(tokens.access_token,"workflow_pause",tempRef)).status==="paused","workflow pause through MCP");
  ok(value(await tool(tokens.access_token,"workflow_resume",tempRef)).status==="resumed","workflow resume through MCP");
  await tick();
  for(let i=0;i<20;i++){if(value(await tool(tokens.access_token,"workflow_status",tempRef)).workflow.state==="FAILED")break;await new Promise(r=>setTimeout(r,100));}
  ok(value(await tool(tokens.access_token,"workflow_status",tempRef)).workflow.state==="FAILED","incorrect digest fails workflow");
  ok(value(await tool(tokens.access_token,"workflow_retry",tempRef)).status==="retrying","workflow retry through MCP");
  ok(value(await tool(tokens.access_token,"workflow_cancel",tempRef)).status==="cancelled","workflow cancel through MCP");
  ok(value(await tool(tokens.access_token,"workflow_status",tempRef)).workflow.state==="CANCELLED","cancelled workflow remains terminal");
  const evidence=value(await tool(tokens.access_token,"task_evidence_get",{project:"workflow-qualification",workflow_id:createdWorkflow.workflow_id,step_key:"hash"}));
  ok(evidence.evidence.verified===true&&typeof evidence.evidence.result_sha256==="string","workflow step evidence stored");
  const finalized=value(await tool(tokens.access_token,"execution_finalize",{project:"workflow-qualification",workflow_id:createdWorkflow.workflow_id}));
  ok(finalized.verified===true&&finalized.verified_steps===2,"workflow finalization rechecks result integrity");
  const audit=value(await tool(tokens.access_token,"execution_audit",{project:"workflow-qualification",limit:20}));
  ok(audit.events.some(x=>x.event==="workflow_started")&&audit.events.some(x=>x.event==="project_updated"),"workflow and project audit history");
  const system=value(await tool(tokens.access_token,"system_health"));
  ok(system.status==="online"&&system.database==="online"&&system.persistence_probe==="verified","MCP system health");
  const gh=mock.get("https://api.github.com");
  gh.intercept({path:"/repos/octo/repo",method:"GET"}).reply(200,JSON.stringify({id:7,full_name:"octo/repo",private:false,archived:false,default_branch:"main",updated_at:"2026-11-25T00:00:00Z"}),{headers:{"content-type":"application/json"}});
  gh.intercept({path:"/repos/octo/repo/commits/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/status",method:"GET"}).reply(200,JSON.stringify({state:"success",total_count:1,statuses:[{context:"ci",state:"success",description:"passed",updated_at:"2026-11-25T00:00:00Z"}]}),{headers:{"content-type":"application/json"}});
  gh.intercept({path:"/repos/octo/repo/actions/runs/123",method:"GET"}).reply(200,JSON.stringify({id:123,status:"completed",conclusion:"success",run_number:3,head_sha:"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",html_url:"https://github.com/octo/repo/actions/runs/123",updated_at:"2026-11-25T00:00:00Z"}),{headers:{"content-type":"application/json"}});
  const repoStatus=value(await tool(tokens.access_token,"github_repository_status",{owner:"octo",repo:"repo"}));
  ok(repoStatus.verified&&repoStatus.repository.default_branch==="main","public GitHub repository read adapter");
  const commitStatus=value(await tool(tokens.access_token,"github_commit_status",{owner:"octo",repo:"repo",sha:"a".repeat(40)}));
  ok(commitStatus.verified&&commitStatus.state==="success","public GitHub commit status adapter");
  const runStatus=value(await tool(tokens.access_token,"github_workflow_status",{owner:"octo",repo:"repo",run_id:123}));
  ok(runStatus.verified&&runStatus.conclusion==="success","public GitHub Actions run adapter");

  // Actual workerd D1 and protected MCP, simulated GitHub responses only.
  const qp="eg-qualification-workerd",headSha="a".repeat(40),qualificationNames=["Qualification","OAuth and MCP runtime qualification","Exact Preview HTTP and isolation qualification"];
  ok(value(await tool(tokens.access_token,"project_create",{project:qp,record:{goal:"Release evidence integration",repository:{owner:"19wolfalone92",repo:"Execution-Guard"}}})).status==="created","release qualification project created");
  gh.intercept({path:"/repos/19wolfalone92/Execution-Guard",method:"GET"}).reply(200,JSON.stringify({id:7,full_name:"19wolfalone92/Execution-Guard",default_branch:"main",private:false,archived:false}),{headers:{"content-type":"application/json"}});
  gh.intercept({path:"/repos/19wolfalone92/Execution-Guard/git/ref/heads/audit/oauth-e2e-20261125",method:"GET"}).reply(200,JSON.stringify({ref:"refs/heads/audit/oauth-e2e-20261125",object:{type:"commit",sha:headSha}}),{headers:{"content-type":"application/json"}});
  gh.intercept({path:"/repos/19wolfalone92/Execution-Guard/actions/runs?head_sha="+headSha+"&per_page=100",method:"GET"}).reply(200,JSON.stringify({total_count:3,workflow_runs:qualificationNames.map((name,i)=>({id:i+101,name,head_sha:headSha,status:"completed",conclusion:"success"}))}),{headers:{"content-type":"application/json"}});
  const proof=value(await tool(tokens.access_token,"workflow_create",{project:qp,name:"release qualification",idempotency_key:"release-qualification-workerd",steps:[
    {key:"health",operation:"health_probe",input:{}},
    {key:"repo",operation:"github_repository_status",input:{owner:"19wolfalone92",repo:"Execution-Guard"}},
    {key:"head",operation:"github_branch_head",input:{owner:"19wolfalone92",repo:"Execution-Guard",branch:"audit/oauth-e2e-20261125"},depends_on:["repo"]},
    {key:"ci",operation:"github_actions_for_branch",input:{branch_step:"head"},depends_on:["head"]},
    {key:"collect",operation:"qualification_collect",depends_on:["health","repo","head","ci"]},
    {key:"verify",operation:"qualification_verify",depends_on:["collect"]},
    {key:"save",operation:"qualification_checkpoint",depends_on:["verify"]}
  ]}));
  ok(proof.status==="created","seven-stage release proof created through MCP");
  const proofRef={project:qp,workflow_id:proof.workflow_id};
  ok(value(await tool(tokens.access_token,"workflow_start",proofRef)).status==="started","release proof queued");
  let proofState;
  for(let i=0;i<12;i++){await tick();await new Promise(r=>setTimeout(r,100));proofState=value(await tool(tokens.access_token,"workflow_status",proofRef));if(["SUCCEEDED","FAILED"].includes(proofState.workflow.state))break;}
  console.log("RELEASE DAG EVIDENCE "+JSON.stringify(proofState));
  ok(proofState.workflow.state==="SUCCEEDED"&&proofState.steps.length===7&&proofState.steps.every(s=>s.evidence.verified&&s.attempts===1),"all seven release proof steps persisted in actual workerd D1");
  const proofSaved=proofState.steps.find(s=>s.key==="save").result;
  const proofRead=value(await tool(tokens.access_token,"checkpoint_get",{project:proofSaved.checkpoint}));
  ok(proofRead.found&&proofRead.revision===1&&JSON.parse(proofRead.value).snapshot.sha===headSha&&JSON.parse(proofRead.value).sha256===proofSaved.sha256,"release proof checkpoint read through MCP");
  ok(value(await tool(tokens.access_token,"execution_finalize",proofRef)).verified,"release proof independently finalized");
  // The legacy browser suite is still run unchanged by the separate default Preview CI mode.
  if(preview&&!adminTest)for(const rateLimited of [false,true]){
    // Execute the exact shared browser MCP suite against protected workerd,
    // using simulated upstream GitHub responses only (not a live OAuth claim).
    const project="eg-qualification-browser-"+crypto.randomUUID(),proofProject=project+"-p",sha="b".repeat(40),target={owner:"19wolfalone92",repo:"Execution-Guard"};
    const reply=(path,data)=>gh.intercept({path,method:"GET"}).reply(200,JSON.stringify(data),{headers:{"content-type":"application/json"}});
    const root="/repos/19wolfalone92/Execution-Guard",metadata={id:7,full_name:"19wolfalone92/Execution-Guard",default_branch:"main",private:false,archived:false};
    if(rateLimited)gh.intercept({path:root,method:"GET"}).reply(403,JSON.stringify({message:"API rate limit exceeded"}),{headers:{"content-type":"application/json","x-ratelimit-remaining":"0"}});else reply(root,metadata);
    reply(root+"/commits/"+sha+"/status",{state:"success",total_count:0,statuses:[]});reply(root+"/actions/runs/123",{id:123,status:"completed",conclusion:"success",head_sha:sha});
    reply(root,metadata);reply(root+"/git/ref/heads/audit/oauth-e2e-20261125",{ref:"refs/heads/audit/oauth-e2e-20261125",object:{type:"commit",sha}});
    reply(root+"/actions/runs?head_sha="+sha+"&per_page=100",{total_count:3,workflow_runs:qualificationNames.map((name,i)=>({id:i+201,name,head_sha:sha,status:"completed",conclusion:"success"}))});
    const inventory=(await rpc(tokens.access_token,"tools/list")).tools;
    const report={project,proof_project:proofProject,sha,state:"AUTHORIZED",owner_verified:true,refresh:true,tools:Object.fromEntries(inventory.map(t=>[t.name,{valid:false,scope:t.securitySchemes[0].scopes.includes("eg:write")?true:null}]))};let rev=0;
    const raw=async(access,method,params)=>{const r=await call("/mcp-private",{method:"POST",headers:{"Content-Type":"application/json",...(access?{Authorization:"Bearer "+access}:{})},body:JSON.stringify({jsonrpc:"2.0",id:1234,method,params})});return {http:r.status,data:await r.json().catch(()=>({}))};};
    const persist=async()=>{const x=value(await tool(tokens.access_token,"checkpoint_put",{project:proofProject,expected_revision:rev,value:JSON.stringify(report)}));assert.equal(x.status,"saved",JSON.stringify(x));rev=x.revision;};
    await persist();
    const suite=new Function("return ("+mcpSuiteSource+")")();
    await suite({rpc:raw,access:tokens.access_token,tools:inventory,report,project,proofProject,persist,uuid:()=>crypto.randomUUID(),digestHex:async x=>createHash("sha256").update(x).digest("hex"),sleep:async()=>{},status:()=>{},fixture:{run_id:123,sha}});
    console.log("BROWSER SUITE "+JSON.stringify({all:report.all_tools_valid,state:report.state,groups:report.group_failures,tools:report.tools}));
    if(rateLimited){ok(!report.all_tools_valid&&report.tools.github_repository_status.failed===true&&Object.entries(report.tools).filter(([n])=>n!=="github_repository_status").every(([,v])=>v.valid)&&report.state==="SUCCEEDED"&&report.workflow_evidence?.verified,"simulated GitHub 403 is isolated; other 25 tools and DAG continue");}
    else ok(report.all_tools_valid&&report.state==="SUCCEEDED"&&report.workflow_evidence?.verified,"same browser suite exercises all 26 tools and DAG on protected workerd");
  }

  if(adminTest){
    const access=tokens.access_token, project="qualification";
    const permission=value(await tool(access,"admin_permissions"));
    ok(permission.owner_verified&&permission.administrative_control===false,"administrative extension cannot escalate owner OAuth");
    for(const n of ["admin_health","executor_health","executor_capabilities"]){
      const x=value(await tool(access,n));ok(x.bounded_executor==="AVAILABLE"&&x.heavy_executor==="NOT_CONNECTED",n+" distinguishes bounded and heavy execution");
    }
    const refs=value(await tool(access,"admin_resource_list"));ok(refs.resources.length===7&&refs.resources.every(x=>x.live_inventory_verified===false),"administrative resource references not overstated");
    const mockRepo=()=>mock.get("https://api.github.com").intercept({path:"/repos/19wolfalone92/Execution-Guard",method:"GET"}).reply(200,JSON.stringify({id:7,full_name:"19wolfalone92/Execution-Guard",default_branch:"main",private:false,archived:false}),{headers:{"content-type":"application/json"}});
    mockRepo();
    const registry=value(await tool(access,"admin_capabilities"));
    ok(registry.capabilities.find(x=>x.capability_id==="github_public_read").availability==="AVAILABLE"&&registry.capabilities.find(x=>x.capability_id==="sites_control").availability==="EXTERNAL_BLOCKER","actual protected registry probes bounded GitHub and denies absent Sites adapter");
    mockRepo();
    const invalid=value(await tool(access,"admin_operation_validate",{operation:"deployment_execute",project}));
    ok(invalid.validated===false&&invalid.executed===false&&invalid.availability==="EXTERNAL_BLOCKER","unavailable deployment blocked");
    const prepared=value(await tool(access,"admin_operation_prepare",{operation:"deployment_execute",project}));
    ok(prepared.prepared===false&&prepared.executed===false,"no invented admin grant");
    ok(value(await tool(access,"admin_operation_status")).executed===false,"no invented admin execution status");
    const dedup=value(await tool(access,"executor_submit",{project,idempotency_key:"qualification1",kind:"sha256_verify",payload:{text:"proof",expected_sha256:createHash("sha256").update("proof").digest("hex")}}));
    ok(dedup.task_id===queued.task_id,"alias uses existing scheduler and same idempotency ledger");
    ok(value(await tool(access,"executor_status",{project,task_id:queued.task_id})).result.verified===true,"alias reads existing persisted verified result");
    const cancel=value(await tool(access,"executor_submit",{project,idempotency_key:"admin-cancel-0001",kind:"health_probe",payload:{}}));
    ok(value(await tool(access,"executor_cancel",{project,task_id:cancel.task_id})).state==="cancelled","alias cancels queued task");
    ok(Array.isArray(value(await tool(access,"admin_audit",{project:"workflow-qualification",limit:10})).events),"alias reads scoped audit");
  }else{
    const hidden=await call("/mcp-private",{method:"POST",headers:{Authorization:"Bearer "+tokens.access_token,"Content-Type":"application/json"},body:JSON.stringify({jsonrpc:"2.0",id:2010,method:"tools/call",params:{name:"executor_submit",arguments:{project:"qualification",idempotency_key:"hidden-admin-0001",kind:"health_probe",payload:{}}}})});
    const hiddenBody=await json(hidden);ok(!!hiddenBody.error||hiddenBody.result?.isError===true,"disabled administrative alias cannot execute");
  }
  const ownedInventory=(await rpc(tokens.access_token,"tools/list")).tools;
  if(outputTest){
   assert.equal(ownedInventory.length,39);
   for(const t of ownedInventory)assert.deepEqual(t.outputSchema,OUTPUT_SCHEMAS[t.name]);
   assert.deepEqual([...outputCoverage.keys()].sort(),Object.keys(OUTPUT_SCHEMAS).sort(),"positive response coverage");
   console.log("OUTPUT SCHEMA COVERAGE "+JSON.stringify(Object.fromEntries(outputCoverage)));
   if(process.env.EG_OUTPUT_EVIDENCE_FILE){const sorted=outputValidationMs.slice().sort((a,b)=>a-b),q=x=>sorted[Math.ceil(x*sorted.length)-1];writeFileSync(process.env.EG_OUTPUT_EVIDENCE_FILE,JSON.stringify({scope:"isolated synthetic workerd; no production credentials",coverage:Object.fromEntries(outputCoverage),samples:outputSamples,validation_ms:{n:sorted.length,p50:q(.5),p95:q(.95),p99:q(.99)}},null,2)+"\n");}
   const legacy=await call("/mcp-private",{method:"POST",headers:{Authorization:"Bearer "+tokens.access_token,"Content-Type":"application/json","MCP-Protocol-Version":"2025-03-26"},body:JSON.stringify({jsonrpc:"2.0",id:3000,method:"tools/list"})});
   const legacyBody=await json(legacy);ok(legacyBody.result.tools.length===39&&legacyBody.result.tools.every(x=>!Object.hasOwn(x,"outputSchema")),"older protocol retains original discovery");
   const legacyCall=await call("/mcp-private",{method:"POST",headers:{Authorization:"Bearer "+tokens.access_token,"Content-Type":"application/json","MCP-Protocol-Version":"2025-03-26"},body:JSON.stringify({jsonrpc:"2.0",id:3001,method:"tools/call",params:{name:"whoami",arguments:{}}})});
   const legacyResult=(await json(legacyCall)).result;ok(!Object.hasOwn(legacyResult,"structuredContent")&&value(legacyResult).owner_verified,"older protocol retains text-only wire format");
  }else ok(ownedInventory.every(t=>!Object.hasOwn(t,"outputSchema")),"output schemas disabled by default");
  for(const t of ownedInventory){
    const raw=await call("/mcp-private",{method:"POST",headers:{Authorization:"Bearer "+tokens.access_token,"Content-Type":"application/json"},body:JSON.stringify({jsonrpc:"2.0",id:1002,method:"tools/call",params:{name:t.name,arguments:{unexpected:true}}})});
    const b=await json(raw);
    ok(!!b.error||b.result?.isError===true,"invalid arguments rejected even for full-scope owner: "+t.name);
  }
  const refresh=await tokenRequest({grant_type:"refresh_token",client_id:clientId,refresh_token:tokens.refresh_token,resource});assert.equal(refresh.status,200,await refresh.clone().text());const refreshed=await json(refresh);
  ok(value(await tool(refreshed.access_token,"whoami")).owner_verified,"refreshed token usable");
  // RFC 6749 §10.5: replay of a genuine authorization code revokes its grant and tokens.
  // Exercise replay only after using and refreshing the legitimate token.
  const replay=await exchange(code);ok(replay.status>=400,"authorization code cannot replay");
  const revoked=await call("/mcp-private",{method:"POST",headers:{Authorization:"Bearer "+refreshed.access_token,"Content-Type":"application/json"},body:JSON.stringify({jsonrpc:"2.0",id:99,method:"tools/list"})});
  ok(revoked.status===401,"replay revokes previously issued tokens");
  const readOnly=await issue("eg:read");const readTokenResponse=await exchange(readOnly.code);assert.equal(readTokenResponse.status,200,await readTokenResponse.clone().text());const readTokens=await json(readTokenResponse);
  ok(value(await tool(readTokens.access_token,"checkpoint_get",{project:"qualification"})).found,"read-only scope permits read");
  const readonlyTick=await json(await tickRequest(readTokens.access_token));ok(!!readonlyTick.error,"qualification tick rejects read-only token");
  const blocked=await tool(readTokens.access_token,"checkpoint_put",{project:"qualification",expected_revision:1,value:"forbidden"});
  ok(blocked.isError===true,"read-only scope cannot write");
  const unchanged=value(await tool(readTokens.access_token,"checkpoint_get",{project:"qualification"}));ok(unchanged.value==="proof"&&unchanged.revision===1,"scope denial leaves data unchanged");
  const allTools=(await rpc(readTokens.access_token,"tools/list")).tools;
  const expectedTools=["task_submit","task_status","task_cancel","whoami","checkpoint_get","checkpoint_put","project_create","project_get","project_update","project_history","project_resume","workflow_create","workflow_start","workflow_status","workflow_pause","workflow_resume","workflow_cancel","workflow_retry","workflow_dependencies_get","task_evidence_get","github_repository_status","github_commit_status","github_workflow_status","execution_audit","execution_finalize","system_health"];
  if(adminTest)expectedTools.push(...["admin_capabilities","admin_health","admin_permissions","admin_resource_list","admin_operation_validate","admin_operation_prepare","admin_operation_status","executor_health","executor_capabilities","executor_submit","executor_status","executor_cancel","admin_audit"]);
  ok(allTools.length===expectedTools.length&&new Set(allTools.map(t=>t.name)).size===expectedTools.length&&expectedTools.every(n=>allTools.some(t=>t.name===n)),"exactly "+expectedTools.length+" unique MCP tools with unchanged names");
  console.log("MCP TOOL INVENTORY "+JSON.stringify(allTools.map(t=>t.name)));
  for(const t of allTools){
    ok(t.inputSchema.type==="object"&&t.inputSchema.additionalProperties===false&&Array.isArray(t.inputSchema.required)&&t.securitySchemes?.[0]?.scopes?.includes("eg:read"),"tool schema and read scope: "+t.name);
    const raw=await call("/mcp-private",{method:"POST",headers:{Authorization:"Bearer "+readTokens.access_token,"Content-Type":"application/json"},body:JSON.stringify({jsonrpc:"2.0",id:1000,method:"tools/call",params:{name:t.name,arguments:{unexpected:true}}})});
    const b=await json(raw);
    ok(!!b.error||b.result?.isError===true,"invalid arguments or missing write scope rejected: "+t.name);
    if(t.securitySchemes[0].scopes.includes("eg:write"))ok(b.result?.isError===true,"read-only caller cannot invoke write tool: "+t.name);
    const noAuth=await call("/mcp-private",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({jsonrpc:"2.0",id:1001,method:"tools/call",params:{name:t.name,arguments:{}}})});
    ok(noAuth.status===401,"unauthenticated tool call rejected: "+t.name);
  }

  if(baselinePath){
    await switchWorker(baselinePath);
    const rolled=await rpc(readTokens.access_token,"initialize",{protocolVersion:"2025-11-25",capabilities:{},clientInfo:{name:"rollback",version:"1"}});
    ok(rolled.serverInfo.version==="0.5.0","rollback loads original Worker");
    ok(value(await tool(readTokens.access_token,"checkpoint_get",{project:"qualification"})).value==="proof","legacy read and OAuth session survive rollback");
    ok(value(await tool(readTokens.access_token,"task_status",{project:"qualification",task_id:queued.task_id})).result.verified===true,"legacy task survives rollback");
    await switchWorker(candidatePath);
    const restored=value(await tool(readTokens.access_token,"execution_finalize",{project:"workflow-qualification",workflow_id:createdWorkflow.workflow_id}));
    ok(restored.verified===true,"candidate evidence survives rollback and re-upgrade");
  }
  }
  mock.assertNoPendingInterceptors();
  console.log("QUALIFICATION PASS: "+checks+" assertions; actual workerd and OAuth library; simulated GitHub only.");
}finally{await mf.dispose();await mock.close();rmSync(persistence,{recursive:true,force:true});}

/* Independent production smoke, read-only, no OAuth secrets or issued tokens. */
if(!preview)try {
  const live=(path,opts={})=>fetch(host+path,{...opts,redirect:"manual",signal:AbortSignal.timeout(12000)});
  const healthResponse=await live("/health");assert.equal(healthResponse.status,200);
  const health=await healthResponse.json();
  assert.equal(health.status,"online");assert.equal(health.database,"online");
  assert.equal(health.persistence_probe,"verified");assert.equal(health.oauth?.discovery,"verified");
  const clientResponse=await live("/oauth/client-info");assert.equal(clientResponse.status,200);
  const client=await clientResponse.json();assert.equal(client.status,"ready");assert.equal(client.redirect_uri,redirect);
  const authResponse=await live("/.well-known/oauth-authorization-server");assert.equal(authResponse.status,200);
  const metadata=await authResponse.json();assert.equal(metadata.issuer,host);assert.equal(metadata.authorization_response_iss_parameter_supported,true);assert.ok(metadata.code_challenge_methods_supported.includes("S256"));
  const privateResponse=await live("/mcp-private",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({jsonrpc:"2.0",id:1,method:"tools/list"})});
  assert.equal(privateResponse.status,401);assert.match(privateResponse.headers.get("WWW-Authenticate")||"",/resource_metadata=/);
  console.log("LIVE SMOKE PASS: D1, persistence, discovery, registered client, unauthenticated MCP rejected. No user sign-in attempted.");
}catch(e){console.log("LIVE SMOKE NOT CONFIRMED: "+(e?.name||"Error"));}
