import {dailyProbe, fetchJSON, kiloProbe, MODEL} from "./probe.mjs";
const GM="gemini-3.1-flash-lite";
export function routes(env,now=Date.now()){
  const expiry=Date.parse(env.EG_PREVIEW_GEMINI_FREE_UNTIL??"");
  return {kilo:true,gemini:typeof env.EG_PREVIEW_GEMINI_FREE_KEY==="string"&&!!env.EG_PREVIEW_GEMINI_FREE_KEY&&Number.isFinite(expiry)&&expiry>now&&expiry-now<=7*86400000};
}
export function providerList(env){
  return [{provider:"kilo",model:MODEL,configured:true},{provider:"gemini",model:GM,configured:routes(env).gemini}];
}
export async function geminiProbe(env,db,owner,fetcher,now=new Date()){
  if(!routes(env,+now).gemini)return {error:"gemini_free_project_not_admitted"};
  const key=env.EG_PREVIEW_GEMINI_FREE_KEY;
  return dailyProbe(db,owner+":gemini",async()=>{
    const begin=Date.now();
    const meta=await fetchJSON(fetcher,"",undefined,key);
    if(meta.error)return meta;
    if(meta.name!=="models/"+GM||!Array.isArray(meta.supportedGenerationMethods)||!meta.supportedGenerationMethods.includes("generateContent"))return {error:"exact_model_unavailable"};
    const r=await fetchJSON(fetcher,"",{
      contents:[{parts:[{text:"Synthetic arithmetic test: what is 18 plus 24? Reply only with the digits."}]}],
      generationConfig:{maxOutputTokens:64,temperature:0,thinkingConfig:{thinkingLevel:"minimal"}}
    },key);
    if(r.error)return r;
    const c=r.candidates?.[0],parts=c?.content?.parts;
    if((r.modelVersion!==GM&&!(typeof r.modelVersion==="string"&&r.modelVersion.startsWith(GM+"-")))||
      r.candidates?.length!==1||c?.finishReason!=="STOP"||!Array.isArray(parts)||
      parts.some(p=>p.functionCall||p.executableCode||p.codeExecutionResult)||
      parts.filter(p=>!p.thought).map(p=>p.text??"").join("").trim()!=="42")return {error:"receipt_not_verified"};
    return {status:"verified",provider:"gemini",model:GM,synthetic:true,elapsed_ms:Date.now()-begin,
      cost_basis:"operator_attested_free_project_and_published_model_pricing",explicit_cost_receipt:false};
  },now);
}
export async function qualifyPair(kind,env,owner,fetcher=fetch,now=new Date()){
  const k=()=>kiloProbe(env.DB,owner,fetcher,now), g=()=>geminiProbe(env,env.DB,owner,fetcher,now);
  if(kind==="kilo")return k();
  if(kind==="gemini")return g();
  if(kind==="parallel"){
    if(!routes(env,+now).gemini)return {error:"gemini_free_project_not_admitted"};
    const [kilo,gemini]=await Promise.all([k(),g()]);
    return {status:kilo.status==="verified"&&gemini.status==="verified"?"verified":"partial",kilo,gemini};
  }
  if(kind!=="auto")return {error:"invalid_route"};
  const first=await k();
  if(!["quota_exhausted","provider_unavailable"].includes(first.error))return first;
  if(!routes(env,+now).gemini)return first;
  return {fallback_from:"kilo",first_error:first.error,...await g()};
}
