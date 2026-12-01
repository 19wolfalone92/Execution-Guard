import assert from "node:assert/strict";
import {writeFile} from "node:fs/promises";
import {createHash} from "node:crypto";
import {cf,deployment} from "./production-backup.mjs";

const host="https://execution-guard.19wolf-alone92.workers.dev";
const clientMetadata="https://chatgpt.com/oauth/client.json";
const namespace="d3767e65d3924038abb362c607a4dcf3";
const out={status:"BLOCKED",scope:"Live public production authorization-surface and KV KEY METADATA inspection only; no token/grant VALUE read, issuance, authenticated MCP discovery or lifecycle PASS",repository:process.env.GITHUB_REPOSITORY,qualification_sha:process.env.GITHUB_SHA,run:process.env.GITHUB_RUN_ID,checked_at:new Date().toISOString(),primary_authorization_modified:false};
const request=async(path,options={})=>{
 assert.ok(path.startsWith(host+"/")||path===clientMetadata,"fixed public origins only");
 return fetch(path,{...options,redirect:"manual",signal:AbortSignal.timeout(20000),headers:{"Cache-Control":"no-store",...options.headers}});
};
try{
 assert.equal(process.env.GITHUB_REPOSITORY,"19wolfalone92/Execution-Guard");
 assert.equal(process.env.GITHUB_REF,"refs/heads/qualification/eg060-production");
 assert.equal(process.env.CLOUDFLARE_ACCOUNT_ID,"04b45c9393f4e12159c6b8118ec54791");
 if(process.env.EG_CP60_RFC7009_ONLY==="1"){
  out.scope="Incremental RFC7009 invalid-token route check only; no real grant revocation and no repeated earlier route/KV probes";
  const before=await deployment();assert.equal(before[0].id,"db1cdae7-dd75-41a8-900b-37bc909a6f6b");
  assert.deepEqual(before[0].versions,[{id:"d22e328d-1dea-41e2-ae6b-bb1f9f671ece",percentage:100}]);
  const infoResponse=await request(host+"/oauth/client-info");assert.equal(infoResponse.status,200);const info=await infoResponse.json();
  const endpoint=host+"/oauth/token";
  const r=await request(endpoint,{method:"POST",headers:{"Content-Type":"application/x-www-form-urlencoded"},body:new URLSearchParams({client_id:info.client_id,token:"cp60-invalid-probe-not-a-token",token_type_hint:"access_token"})});
  out.rfc7009={endpoint,http:r.status,client:"existing public registered client",token:"intentionally invalid synthetic value; not an active token",genuine_revocation_verified:false};
  assert.equal(r.status,200,"RFC7009 invalid-token response");
  const after=await deployment();assert.deepEqual(after,before);out.deployment=after;
  out.status="RECORDED_RFC7009_INVALID_TOKEN_ONLY";out.full_oauth_lifecycle="UNVERIFIED";
 }else{
 const before=await deployment();assert.equal(before[0].id,"db1cdae7-dd75-41a8-900b-37bc909a6f6b");
 assert.deepEqual(before[0].versions,[{id:"d22e328d-1dea-41e2-ae6b-bb1f9f671ece",percentage:100}]);
 const infoResponse=await request(host+"/oauth/client-info");assert.equal(infoResponse.status,200);const info=await infoResponse.json();
 assert.equal(info.status,"ready");assert.equal(info.redirect_uri,"https://chatgpt.com/connector_platform_oauth_redirect");
 assert.equal(info.token_endpoint_auth_method,"none");assert.ok(typeof info.client_id==="string"&&info.client_id.length>0);
 out.registered_client={http:infoResponse.status,ready:true,client_id_sha256:createHash("sha256").update(info.client_id).digest("hex"),redirect_uri:info.redirect_uri,token_endpoint_auth_method:info.token_endpoint_auth_method};
 const discovery=await request(host+"/.well-known/oauth-authorization-server");assert.equal(discovery.status,200);const a=await discovery.json();assert.equal(a.issuer,host);
 out.authorization_metadata={http:discovery.status,issuer:a.issuer,authorization_endpoint:a.authorization_endpoint,token_endpoint:a.token_endpoint,registration_endpoint:a.registration_endpoint??null,revocation_endpoint:a.revocation_endpoint??null,code_challenge_methods_supported:a.code_challenge_methods_supported,client_id_metadata_document_supported:a.client_id_metadata_document_supported};
 const metadataResponse=await request(clientMetadata);out.chatgpt_metadata={http:metadataResponse.status};
 if(metadataResponse.status===200){const m=await metadataResponse.json();const redirects=m.redirect_uris||[];out.chatgpt_metadata={http:200,redirect_count:redirects.length,expected_hosted_callback:redirects.includes(info.redirect_uri),loopback_callback_present:redirects.some(u=>{try{return ["127.0.0.1","localhost","[::1]"].includes(new URL(u).hostname)}catch{return false}})};}
 const auth=new URL(host+"/authorize");
 for(const [k,v] of Object.entries({client_id:info.client_id,redirect_uri:"http://127.0.0.1:6276/oauth/callback",response_type:"code",scope:"eg:read",resource:host+"/mcp-private",state:"cp60-public-negative-no-authorization",code_challenge:"A".repeat(43),code_challenge_method:"S256"}))auth.searchParams.set(k,v);
 const wrongRedirect=await request(auth.href);out.inspector_loopback_with_registered_client={http:wrongRedirect.status,accepted:wrongRedirect.status===200};assert.ok(wrongRedirect.status>=400,"unregistered loopback unexpectedly accepted");
 auth.searchParams.set("client_id","cp60-unregistered-inspector");const unapproved=await request(auth.href);out.unapproved_client={http:unapproved.status};assert.equal(unapproved.status,403);
 // Invalid bodies cannot register a client or revoke a genuine grant, even if a route exists.
 const register=await request(host+"/oauth/register",{method:"POST",headers:{"Content-Type":"application/json"},body:"{}"});out.registration_route={http:register.status};
 const revoke=await request(host+"/oauth/revoke",{method:"POST",headers:{"Content-Type":"application/x-www-form-urlencoded"},body:new URLSearchParams({token:"cp60-invalid-probe-not-a-token"})});out.revocation_route={http:revoke.status,scope:"invalid token route check only; not real revocation"};
 // Inspect only key metadata emitted by the pinned SDK; NEVER request any KV value.
 const counts={own_grant_keys:0,metadata_present:0,metadata_absent:0,registered_client:0,cimd_client:0,other_client:0,expected_resource:0,expected_redirect:0};let cursor,complete=false;
 for(let page=0;page<10;page++){
  const q=new URLSearchParams({prefix:"grant:336868992:",limit:"1000",...(cursor?{cursor}:{})});
  const r=await cf("/storage/kv/namespaces/"+namespace+"/keys?"+q);
  if(!r.ok){out.grant_metadata={status:"UNVERIFIED",http:r.http,error_codes:r.errors,values_read:0};break;}
  for(const key of r.result||[]){if(key.name.slice("grant:336868992:".length).includes(":"))continue;counts.own_grant_keys++;
   const m=key.metadata;if(!m?.clientId){counts.metadata_absent++;continue;}counts.metadata_present++;
   if(m.clientId===info.client_id)counts.registered_client++;else if(m.clientId===clientMetadata)counts.cimd_client++;else counts.other_client++;
   if(m.resource===host+"/mcp-private")counts.expected_resource++;if(m.redirectUri===info.redirect_uri)counts.expected_redirect++;
  }
  cursor=r.info?.cursor;if(!cursor){complete=true;break;}
 }
 if(!out.grant_metadata)out.grant_metadata={status:complete?"METADATA_READ_COMPLETE":"INCOMPLETE",...counts,values_read:0,scope:"retained key metadata; not proof of token validity or mapping of the active connector to one grant"};
 const after=await deployment();assert.deepEqual(after,before);out.deployment=after;
 out.status="RECORDED_AUTH_SURFACE_ONLY";out.full_oauth_lifecycle="UNVERIFIED";out.authenticated_initialize_tools_list="UNVERIFIED";
 }
}catch(e){out.reason=e.code==="ERR_ASSERTION"?String(e.message).split("\n")[0].slice(0,100):e.name;process.exitCode=1;}
await writeFile("cp60-auth-surface.json",JSON.stringify(out));console.log("EG_CP60_AUTH_SURFACE "+JSON.stringify(out));
