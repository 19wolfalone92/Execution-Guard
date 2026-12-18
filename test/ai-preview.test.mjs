import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {privateFetch} from '../private.mjs';
import {MODEL,kiloProbe} from '../services/intelligence_gateway/probe.mjs';
import {PREVIEW_HOST,HOST} from '../security.mjs';
function d1() {
  const d=new DatabaseSync(':memory:');
  return {d,prepare(sql){const stmt=d.prepare(sql);return {run:async()=>({meta:stmt.run()}),bind(...v){return {run:async()=>({meta:stmt.run(...v)})};}};}};
}
const catalog = (prompt=0) => Response.json({data:[{id:MODEL,pricing:{prompt,completion:"0.0"}}]});
const response = (cost=0) => Response.json({model:MODEL,usage:{cost},choices:[{finish_reason:"stop",message:{content:"42"}}]});
const day=new Date("2026-12-18T00:00:00Z");
test("persisted success; parallel duplicate cannot invoke twice; no credentials or redirects",async()=>{
  const db=d1(); let calls=0;
  const f=async(url,opt)=>{
    assert.match(url,/^https:\/\/ai-gateway\.kilo\.ai\/api\/v1\//);
    assert.equal(opt.redirect,"error"); assert.equal(opt.headers.Authorization,undefined);
    calls++; if(calls===1)return catalog();
    assert.equal(JSON.parse(opt.body).model,MODEL); return response();
  };
  const out=await Promise.all([kiloProbe(db,"1",f,day),kiloProbe(db,"1",f,day)]);
  assert.equal(out.filter(x=>x.status==="verified").length,1);
  assert.equal(out.filter(x=>x.error==="already_claimed_today").length,1);
  assert.equal(calls,2);
  assert.equal(JSON.parse(db.d.prepare("SELECT evidence FROM eg_ai_probe_v1").get().evidence).explicit_zero_cost,true);
});
test("paid catalog denies inference; claim remains consumed",async()=>{
  const db=d1();let calls=0; const f=async()=>{calls++;return catalog("0.001");};
  assert.equal((await kiloProbe(db,"1",f,day)).error,"free_route_unproven");
  assert.equal((await kiloProbe(db,"1",f,day)).error,"already_claimed_today"); assert.equal(calls,1);
});
test("429 and 503 do not retry or fall back",async()=>{
  for(const [status,label] of [[429,"quota_exhausted"],[503,"provider_unavailable"]]){
    let calls=0; const f=async()=>++calls===1?catalog():new Response(null,{status});
    assert.equal((await kiloProbe(d1(),"1",f,day)).error,label); assert.equal(calls,2);
  }
});
test("unknown cost receipt fails",async()=>{
  let calls=0; const f=async()=>++calls===1?catalog():response(null);
  assert.equal((await kiloProbe(d1(),"1",f,day)).error,"receipt_not_verified");
});
const env={EG_ENVIRONMENT:"preview",EG_PREVIEW_READY:"true",EG_AUTH_ENABLED:"true",EG_OWNER_GITHUB_ID:"1",OAUTH_KV:{},GITHUB_CLIENT_ID:"a",GITHUB_CLIENT_SECRET:"b",DB:{},EG_PREVIEW_AI_PROBE:"true"};
const ctx={props:{userId:"1"},auth:{scope:["eg:read","eg:write"]}};
async function rpc(method,params,e=env,c=ctx,host=PREVIEW_HOST){
  const r=await privateFetch(new Request(host+"/mcp-private",{method:"POST",body:JSON.stringify({jsonrpc:"2.0",id:1,method,params})}),e,c);
  return [r.status,await r.json()];
}
test("MCP advertises only opted-in Preview tools; denies unauthenticated, unexpected arguments and emergency-stop",async()=>{
  const [,listed]=await rpc("tools/list",{}); assert(listed.result.tools.some(t=>t.name==="ai_benchmark"));
  const [,off]=await rpc("tools/list",{}, {...env,EG_PREVIEW_AI_PROBE:"false"}); assert(!off.result.tools.some(t=>t.name==="ai_benchmark"));
  const [,prod]=await rpc("tools/list",{}, {...env,EG_ENVIRONMENT:"production"},ctx,HOST); assert(!prod.result.tools.some(t=>t.name==="ai_benchmark"));
  const [http]=await rpc("tools/list",{},env,{props:{userId:"2"},auth:ctx.auth});assert.equal(http,403);
  const [,bad]=await rpc("tools/call",{name:"ai_benchmark",arguments:{prompt:"any"}});assert.equal(bad.error.code,-32602);
  const [,read]=await rpc("tools/call",{name:"ai_benchmark"},env,{...ctx,auth:{scope:["eg:read"]}});assert.equal(read.result.isError,true);
  const [,stopped]=await rpc("tools/call",{name:"ai_benchmark"});assert.equal(JSON.parse(stopped.result.content[0].text).error,"stopped");
});
import {qualifyPair} from '../services/intelligence_gateway/pair.mjs';
const approved={EG_PREVIEW_GEMINI_FREE_KEY:"synthetic-fake-key",EG_PREVIEW_GEMINI_FREE_UNTIL:"2026-12-20T00:00:00Z"};
function mockGemini(url,opt){
  assert(url.startsWith("https://generativelanguage.googleapis.com/v1beta/models/gemini-3.1-flash-lite"));
  assert.equal(opt.headers["x-goog-api-key"],approved.EG_PREVIEW_GEMINI_FREE_KEY);
  assert.equal(opt.redirect,"error");
  return opt.method==="POST"?Response.json({modelVersion:"gemini-3.1-flash-lite",candidates:[{finishReason:"STOP",content:{parts:[{text:"42"}]}}]})
    :Response.json({name:"models/gemini-3.1-flash-lite",supportedGenerationMethods:["generateContent"]});
}
test("parallel: both catalog requests overlap; credentials stay on their fixed host",async()=>{
  let started=0,release;
  const barrier = new Promise(r=>release=r);
  const mocked = async (url,opt)=>{
    if(!opt.method){ if(++started===2)release();await barrier; }
    if(url.includes("kilo.ai")){
      assert.equal(opt.headers["x-goog-api-key"],undefined);return opt.method==="POST"?response():catalog();
    }
    return mockGemini(url,opt);
  };
  const out=await qualifyPair("parallel",{...approved,DB:d1()},"1",mocked,day);
  assert.equal(out.status,"verified");
  assert.equal(out.kilo.explicit_zero_cost,true);
  assert.equal(out.gemini.explicit_cost_receipt,false);
});
test("auto: verified alternate on simulated Kilo 429 and 503; no alternate on 401 or unverifiable cost",async()=>{
  for(const [status,label] of [[429,"quota_exhausted"],[503,"provider_unavailable"],[401,"provider_rejected"],[200,"receipt_not_verified"]]){
    let callsG=0; const mocked=async(url,opt)=>{
      if(url.includes("kilo.ai"))return opt.method==="POST"?status===200?response(null):new Response(null,{status}):catalog();
      callsG++; return mockGemini(url,opt);
    };
    const out=await qualifyPair("auto",{...approved,DB:d1()},"1",mocked,day);
    if(status===429||status===503){assert.equal(out.first_error,label);assert.equal(out.provider,"gemini");assert.equal(out.status,"verified");assert.equal(callsG,2);}
    else {assert.equal(out.error,label);assert.equal(callsG,0);}
  }
});
test("expired Gemini admission makes parallel fail closed before any network outbound",async()=>{
  const out=await qualifyPair("parallel",{...approved,EG_PREVIEW_GEMINI_FREE_UNTIL:"2026-12-17T00:00:00Z",DB:d1()},"1",()=>assert.fail(),day);
  assert.equal(out.error,"gemini_free_project_not_admitted");
});
