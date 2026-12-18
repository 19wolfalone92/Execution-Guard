const BASE = "https://ai-gateway.kilo.ai/api/v1/";
export const MODEL = "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free";
const TABLE = "eg_ai_probe_v1";
const DDL = `CREATE TABLE IF NOT EXISTS ${TABLE} (owner TEXT NOT NULL, day TEXT NOT NULL,
  state TEXT NOT NULL, evidence TEXT, PRIMARY KEY(owner,day))`;
const MAX = 1048576;
const error = (code) => ({error:code});

export async function fetchJSON(fetcher, path, body, geminiKey) {
  const url=geminiKey ? "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.1-flash-lite" + (body?":generateContent":"") : BASE + path;
  const response = await fetcher(url, {redirect:"error", signal:AbortSignal.timeout(12000),
    headers:{"Accept":"application/json",...(geminiKey?{"x-goog-api-key":geminiKey}:{}),...(body ? {"Content-Type":"application/json"} : {})},
    ...(body ? {method:"POST",body:JSON.stringify(body)} : {})});
  if (!response.ok) {
    await response.body?.cancel();
    return error(response.status===429 ? "quota_exhausted" : response.status>=500 ? "provider_unavailable" : "provider_rejected");
  }
  const reader = response.body?.getReader();
  if (!reader) return error("invalid_response");
  const parts=[]; let size=0;
  try {
    for (;;) {
      const {done,value}=await reader.read();
      if (done) break;
      size+=value.length;
      if (size>MAX) {await reader.cancel();return error("response_too_large");}
      parts.push(value);
    }
  } finally { reader.releaseLock(); }
  const bytes=new Uint8Array(size); let off=0;
  for (const p of parts) {bytes.set(p,off);off+=p.length;}
  const value=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes));
  if (!value || typeof value!=="object" || Array.isArray(value) || Object.hasOwn(value,"error")) return error("invalid_response");
  return value;
}
const isZero = v => (typeof v==="number"&&v===0) ||
  (typeof v==="string"&&/^0(?:\.0+)?(?:[eE][+-]?\d+)?$/.test(v));

export async function dailyProbe(db, owner, run, now = new Date()) {
  const day=now.toISOString().slice(0,10);
  // One fixed synthetic inference budget per UTC day. Lost receipts never reopen a claim.
  await db.prepare(DDL).run();
  const claim=await db.prepare(`INSERT OR IGNORE INTO ${TABLE}(owner,day,state) VALUES(?,?,'claimed')`).bind(owner,day).run();
  if (claim.meta?.changes!==1) return error("already_claimed_today");
  let out;
  try {out=await run();} catch {out=error("transport_or_invalid_response");}
  const saved=await db.prepare(`UPDATE ${TABLE} SET state=?,evidence=? WHERE owner=? AND day=? AND state='claimed'`).bind(out.error?"failed":"verified",JSON.stringify(out),owner,day).run();
  return saved.meta?.changes===1?out:error("receipt_not_persisted");
}
export async function kiloProbe(db, owner, fetcher=fetch, now=new Date()) {
  return dailyProbe(db, owner, async()=>{
    const begun=Date.now(); let out;
    const catalog=await fetchJSON(fetcher,"models");
    const rows=Array.isArray(catalog.data)?catalog.data.filter(x=>x?.id===MODEL):[];
    const pricing=rows.length===1?rows[0].pricing:null;
    if(catalog.error) out=error(catalog.error);
    else if(!pricing||!isZero(pricing.prompt)||!isZero(pricing.completion)||!Object.values(pricing).every(isZero)) out=error("free_route_unproven");
    else {
      const r=await fetchJSON(fetcher,"chat/completions",{model:MODEL,stream:false,max_tokens:512,
        messages:[{role:"user",content:"Synthetic arithmetic test: what is 18 plus 24? Reply only with the digits."}]});
      if(r.error) out=error(r.error);
      else {
        const c = r.choices?.[0];
        if(!isZero(r.usage?.cost)||r.model!==MODEL||r.choices?.length!==1||c?.finish_reason!=="stop"||c?.message?.tool_calls?.length||c?.message?.content?.trim?.()!=="42") out=error("receipt_not_verified");
        else out={status:"verified",provider:"kilo",model:MODEL,explicit_zero_cost:true,synthetic:true,elapsed_ms:Date.now()-begun};
      }
    }
    return out;
  },now);
}
