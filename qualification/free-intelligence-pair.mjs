import {DatabaseSync} from "node:sqlite";
import {qualifyPair} from "../services/intelligence_gateway/pair.mjs";
const d=new DatabaseSync("intelligence-pair.sqlite");
const DB={prepare(sql){const stmt=d.prepare(sql);return {run:async()=>({meta:stmt.run()}),bind(...v){return {run:async()=>({meta:stmt.run(...v)})};}};}};
const key=process.env.GEMINI;
if(!key){console.log(JSON.stringify({error:"gemini_key_missing"}));process.exit(1);}
const env={DB,EG_PREVIEW_GEMINI_FREE_KEY:key,
  // Expiry for the same owner-confirmed GitHub Secret, not a long-lived Worker approval.
  EG_PREVIEW_GEMINI_FREE_UNTIL:process.env.GEMINI_FREE_CI_EXPIRY};
const events=[];
const receipt=await qualifyPair("parallel",env,"ci-synthetic",async(url,opts)=>{
  const provider=new URL(url).hostname==="ai-gateway.kilo.ai"?"kilo":"gemini";
  const method=opts.method??"GET",start=Date.now();
  const r=await fetch(url,opts);
  events.push({provider,method,http:r.status,started_ms:start,ended_ms:Date.now()});
  return r;
});
const posts=events.filter(x=>x.method==="POST");
console.log(JSON.stringify({receipt,events,post_requests_overlapped:posts.length===2&&Math.max(...posts.map(x=>x.started_ms))<Math.min(...posts.map(x=>x.ended_ms))}));
if(receipt.status!=="verified"||posts.length!==2)process.exitCode=1;
