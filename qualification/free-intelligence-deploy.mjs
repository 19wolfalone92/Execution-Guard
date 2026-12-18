import {readFileSync,writeFileSync,mkdtempSync,rmSync} from "node:fs";
import {spawnSync} from "node:child_process";
import {tmpdir} from "node:os";
import {join} from "node:path";
const account="04b45c9393f4e12159c6b8118ec54791";
const worker="execution-guard", name="audit-oauth-e2e-20261125";
const branch="qualification/multi-ai-zero-cost-20261218";
const origin="https://"+name+"-"+worker+".19wolf-alone92.workers.dev";
const sha=process.env.GITHUB_SHA;
const read=process.env.CLOUDFLARE_API_TOKEN;
const write=process.env.CLOUDFLARE_MANAGEMENT_TOKEN;
const gemini=process.env.GEMINI;
const expires="2026-12-19T00:00:00Z"; // Same attested Free project and validity as the parallel CI.
const out={sha,stage:"preflight"};
const verify=(ok,code)=>{if(!ok)throw Error(code);};
const get=async(url,token)=>{
  const r=await fetch(url,{headers:token?{authorization:"Bearer "+token}:{},redirect:"error",signal:AbortSignal.timeout(15000)});
  verify(r.ok,"read_http_"+r.status);
  return r.json();
};
const cf=(path,token=read)=>get("https://api.cloudflare.com/client/v4"+path,token);
const prod=async()=>{const r=(await cf("/accounts/"+account+"/workers/scripts/"+worker+"/deployments")).result?.deployments?.[0];verify(r?.id&&r.versions?.length,"production_unverified");return [r.id,r.versions.map(v=>[v.version_id,v.percentage])];};
const run=(label,args)=>{
  out.stage=label;
  const r=spawnSync("./node_modules/.bin/wrangler",args,{
    env:{PATH:process.env.PATH,HOME:process.env.HOME,CI:"true",CLOUDFLARE_ACCOUNT_ID:account,CLOUDFLARE_API_TOKEN:write,WRANGLER_SEND_METRICS:"false"},
    encoding:"utf8",timeout:100000,maxBuffer:2**21});
  const combined=(r.stdout||"")+"\n"+(r.stderr||"");
  out[label]={exit:r.status,codes:[...new Set([...combined.matchAll(/\[code:\s*(\d+)\]/g)].map(x=>Number(x[1])))]};
  verify(r.status===0,label+"_failed");
  return r.stdout;
};
let dir,cfg,before;
try{
  verify(process.env.GITHUB_REPOSITORY==="19wolfalone92/Execution-Guard"&&process.env.GITHUB_REF==="refs/heads/"+branch&&process.env.CLOUDFLARE_ACCOUNT_ID===account&&/^[a-f0-9]{40}$/.test(sha||""),"target_mismatch");
  verify(read&&write&&gemini,"credential_missing");
  verify(Date.now()<Date.parse(expires),"free_attestation_expired");
  verify((await cf("/user/tokens/verify",write)).result?.status==="active","management_token_inactive");
  before=out.production_before=await prod();
  const ready=await get(origin+"/qualification/readiness");
  verify(ready.ready===true&&ready.d1_marker==="verified"&&ready.kv_marker==="verified","existing_preview_isolation_unverified");
  const config=JSON.parse(readFileSync("wrangler.jsonc","utf8"));
  verify(config.name===worker&&config.main==="gateway.mjs"&&config.previews?.d1_databases?.length===1&&config.previews?.kv_namespaces?.length===1&&config.previews.d1_databases[0].database_id==="657131f8-b0f4-47f3-ab3d-91840843f2db"&&config.previews.kv_namespaces[0].id==="25a30c61f53b422fa11889babb147fd4","preview_bindings_mismatch");
  verify(config.d1_databases[0].database_id!==config.previews.d1_databases[0].database_id&&config.kv_namespaces[0].id!==config.previews.kv_namespaces[0].id,"storage_not_independent");
  const isolated={name:worker,main:config.main,compatibility_date:config.compatibility_date,compatibility_flags:config.compatibility_flags,
    previews:{...config.previews,vars:{...config.previews.vars,EG_PREVIEW_AI_PROBE:"true",EG_PREVIEW_AI_STOP:"false",EG_PREVIEW_GEMINI_FREE_UNTIL:expires,EG_RELEASE_SHA:sha}}};
  cfg=".free-intelligence-preview-tmp.json";
  writeFileSync(cfg,JSON.stringify(isolated),{mode:0o600,flag:"wx"});
  dir=mkdtempSync(join(tmpdir(),"eg-inference-"));
  const file=join(dir,"secrets.json");
  writeFileSync(file,JSON.stringify({EG_PREVIEW_GEMINI_FREE_KEY:gemini}),{mode:0o600});
  const target=["--config",cfg,"--worker-name",worker,"--name",name];
  const parseList=raw=>{const x=JSON.parse(raw);return Array.isArray(x)?x:x.secrets;};
  const has=(rows,n)=>rows?.some(b=>b===n||b?.name===n);
  const old=parseList(run("list_before",["preview","secret","list",...target,"--json"]));
  verify(["GITHUB_CLIENT_ID","GITHUB_CLIENT_SECRET","EG_PREVIEW_TICK_SECRET","EG_OWNER_GITHUB_ID"].every(n=>has(old,n)),"preview_oauth_secrets_missing");
  // Do not replace an already configured credential belonging to another rollout.
  verify(!has(old,"EG_PREVIEW_GEMINI_FREE_KEY"),"gemini_binding_already_present_review_before_replacing");
  run("secret_bulk",["preview","secret","bulk",file,...target,"--message","Isolated free intelligence Preview"]);
  rmSync(dir,{recursive:true,force:true});dir=undefined;
  const next=parseList(run("list_after",["preview","secret","list",...target,"--json"]));
  verify(old.every(b=>has(next,typeof b==="string"?b:b.name))&&has(next,"EG_PREVIEW_GEMINI_FREE_KEY"),"preview_secret_names_not_preserved");
  run("preview_upload",["preview",...target,"--tag",sha,"--message","Free Intelligence "+sha,"--json"]);
  out.stage="live_readback";
  const observed=await get(origin+"/qualification/version");
  verify(observed.sha===sha&&observed.version_id,"live_candidate_not_confirmed");
  const after=await get(origin+"/qualification/readiness");
  verify(after.ready&&after.d1_marker==="verified"&&after.kv_marker==="verified","preview_no_longer_ready");
  const req=await fetch(origin+"/mcp-private",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({jsonrpc:"2.0",id:1,method:"tools/list"}),redirect:"manual",signal:AbortSignal.timeout(15000)});
  verify(req.status===401,"anonymous_private_mcp_not_denied");
  out.status="preview_deployed_and_anonymous_denied";out.version=observed.version_id;
}catch(e){out.status="blocked";out.failure=/^[a-z0-9_]+$/.test(e?.message||"")?e.message:"unexpected_error";process.exitCode=1;}
finally{if(dir)rmSync(dir,{recursive:true,force:true});if(cfg)rmSync(cfg,{force:true});if(before){try{out.production_after=await prod();out.production_unchanged=JSON.stringify(before)===JSON.stringify(out.production_after);}catch{out.production_unchanged=false;}if(!out.production_unchanged)process.exitCode=1;}console.log(JSON.stringify(out));}
