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
