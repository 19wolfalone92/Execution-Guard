import assert from "node:assert/strict";
import {mkdtemp,writeFile,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {spawnSync} from "node:child_process";
import {canonical,digest,fingerprint,projectedRows,typedProjection} from "./backup-evidence.mjs";
import {auditDataDomain,queryD1,readCatalog,readExactSnapshot,typedSqlDump} from "./d1-snapshot.mjs";

const account=process.env.CLOUDFLARE_ACCOUNT_ID;
const token=process.env.CLOUDFLARE_MANAGEMENT_TOKEN;
const run=process.env.GITHUB_RUN_ID,sha=process.env.GITHUB_SHA;
const priorRun=process.env.EG_PREVIEW_FIXTURE_RUN;
const production="e7699170-b634-48ce-a3b0-733aedb9b898";
const preview="657131f8-b0f4-47f3-ab3d-91840843f2db";
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const out={sha,run,status:"BLOCKED",checks:{}};
let temp,stage="identity";
const call=async(path,credential=token,method="GET",payload)=>{
 const response=await fetch("https://api.cloudflare.com/client/v4/accounts/"+account+path,{
  method,redirect:"error",headers:{Authorization:"Bearer "+credential,...(payload?{"Content-Type":"application/json"}:{})},
  ...(payload?{body:JSON.stringify(payload)}:{}),signal:AbortSignal.timeout(20000)
 });
 const body=await response.json();
  const message=(body.errors||[]).map(e=>e.message).join(" ");
  const detail=/not authorized|prohibited/i.test(message)?"sql_not_authorized":/no such table/i.test(message)?"missing_table":/too many|too large/i.test(message)?"query_limit":/syntax error/i.test(message)?"sql_syntax":undefined;
 return {http:response.status,ok:response.ok&&body.success===true,result:body.result,detail,errors:(body.errors||[]).map(e=>e.code).filter(Number.isInteger)};
};
const query=(id,sql)=>queryD1(call,id,sql);
function validated(response,operation){
 if(response.ok)return response.result;
 throw Object.assign(Error(operation),{http:response.http,codes:response.errors});
}
const create=async(suffix)=>{
 const name="execution-guard-qual-"+run+"-"+suffix;
 const result=validated(await call("/d1/database",token,"POST",{name}),"create");
 const id=result?.uuid||result?.id;
 assert.ok(uuid.test(id)&&![production,preview,out.source_id].includes(id)&&result.name===name,"separate D1");
 const info=validated(await call("/d1/database/"+id),"identity");
 assert.ok((info.uuid||info.id)===id&&info.name===name,"matched test resource");
 return id;
};
const columns=["id","value","parent_id"];
const schema=[
 "CREATE TABLE parent(id INTEGER PRIMARY KEY)",
 "CREATE TABLE fixture(id INTEGER PRIMARY KEY,value,parent_id INTEGER REFERENCES parent(id))",
 "CREATE INDEX fixture_parent ON fixture(parent_id)"
];
async function read(id){
 const domain=await auditDataDomain(sql=>query(id,sql));
 assert.equal(domain.supported,true);
 const snapshot=await readCatalog(sql=>query(id,sql));
 assert.equal(snapshot.schemaHash,domain.schema_sha256);
 assert.deepEqual(snapshot.tables.map(t=>t.name),["fixture","parent"]);
 const tables={};
 for(const table of [{name:"fixture",columns},{name:"parent",columns:["id"]}]){
  const rows=projectedRows(table.columns,await query(id,"SELECT "+typedProjection(table.columns)+" FROM "+table.name+" ORDER BY id"));
  const fp=fingerprint(table.columns,rows);
  assert.ok(String(fp.rows)===domain.tables.find(t=>t.table===table.name)?.rows,"complete projection");
  tables[table.name]={fp,rows};
 }
 return {domain, tables};
}
const summary=snapshot=>({schema:snapshot.domain.schema_sha256,tables:Object.fromEntries(Object.entries(snapshot.tables).map(([k,v])=>[k,v.fp]))});
async function fetchDump(id){
 let bookmark;
 for(let i=0;i<25;i++){
  const response=validated(await call("/d1/database/"+id+"/export",token,"POST",{output_format:"polling",...(bookmark?{current_bookmark:bookmark}:{})}),"export");
  assert.ok(typeof response?.at_bookmark==="string"&&response.at_bookmark&&(!bookmark||bookmark===response.at_bookmark),"stable export identity");
  bookmark=response.at_bookmark;
  if(response.status!=="complete"){
   assert.notEqual(response.status,"error");
   await new Promise(resolve=>setTimeout(resolve,1000));
   continue;
  }
  const url=new URL(response.result.signed_url);
  assert.ok(url.protocol==="https:"&&!url.username&&!url.password,"signed export URL");
  const download=await fetch(url,{redirect:"error",signal:AbortSignal.timeout(30000)});
  assert.ok(download.ok&&download.body);
  const chunks=[];let size=0;
  for await(const bytes of download.body){
   size+=bytes.length;
   assert.ok(size<=1024*1024,"fixture dump limit");
   chunks.push(bytes);
  }
  assert.ok(size>0,"nonempty fixture dump");
  return {bytes:Buffer.concat(chunks),bookmark};
 }
 throw Error("export did not complete");
}
async function restore(id,bytes){
 assert.equal(id,out.restore_id);
 assert.ok(uuid.test(id)&&![production,preview,out.source_id].includes(id));
 const file=join(temp,"import.sql"),config=join(temp,"wrangler.json");
 await writeFile(file,bytes,{mode:0o600});
 await writeFile(config,JSON.stringify({name:"execution-guard-qual-restore",compatibility_date:"2026-11-25",d1_databases:[{binding:"RESTORE_DB",database_name:"execution-guard-qual-"+run+"-restore",database_id:id}]}));
 const result=spawnSync("./node_modules/.bin/wrangler",["d1","execute","RESTORE_DB","--remote","--file",file,"--yes","--config",config],{
  timeout:120000,encoding:"utf8",maxBuffer:1024*1024,env:{PATH:process.env.PATH,HOME:process.env.HOME,CI:"true",CLOUDFLARE_ACCOUNT_ID:account,CLOUDFLARE_API_TOKEN:token,WRANGLER_SEND_METRICS:"false"}
 });
 assert.equal(result.status,0,"D1 import failed");
}
try{
 assert.equal(process.env.GITHUB_REPOSITORY,"19wolfalone92/Execution-Guard");
 assert.equal(process.env.GITHUB_REF,"refs/heads/audit/oauth-e2e-20261125");
 assert.ok(account==="04b45c9393f4e12159c6b8118ec54791"&&token&&/^[0-9]+$/.test(run||"")&&/^[a-f0-9]{40}$/.test(sha||""));
 stage="database_slots";
 const listed=await call("/d1/database?per_page=100");
 assert.ok(Array.isArray(listed.result)&&listed.result.length<=8&&listed.ok);
 stage="create_preview_source";
 const fixture=listed.result.find(x=>x.name==="execution-guard-qual-"+priorRun+"-source");
 if(priorRun){
  assert.ok(/^[0-9]+$/.test(priorRun)&&fixture&&uuid.test(fixture.uuid||fixture.id));
  out.source_id=fixture.uuid||fixture.id;
  out.fixture_run=priorRun;
  assert.ok(![production,preview].includes(out.source_id));
 }else out.source_id=await create("source");
 const settings=validated(await call("/workers/scripts/execution-guard/settings"),"bindings");
 assert.ok(Array.isArray(settings.bindings)&&!JSON.stringify(settings.bindings).includes(out.source_id));
 stage="seed_preview";
 const blob=Buffer.from(Array.from({length:256},(_,i)=>i)).toString("hex");
 const cells=["CAST(X'610062' AS TEXT)","'é'","'é'","X'"+blob+"'","-9223372036854775808","9223372036854775807","NULL","''","X''","CAST(X'FF' AS TEXT)"];
 if(!priorRun)validated(await call("/d1/database/"+out.source_id+"/query",token,"POST",{sql:schema.join(";")+"; INSERT INTO parent VALUES(1); INSERT INTO fixture VALUES "+cells.map((v,i)=>"("+String(i+1)+","+v+",1)").join(",")+";"}),"seed");
 stage="source_exact_read";
 const source=await read(out.source_id);
 const expected=[["text","610062"],["text","C3A9"],["text","65CC81"],["blob",blob.toUpperCase()],["integer","-9223372036854775808"],["integer","9223372036854775807"],["null",null],["text",""],["blob",""],["text","FF"]];
 assert.deepEqual(source.tables.fixture.rows.map(r=>r[1]),expected);
 const rejected=projectedRows(["v"],await query(out.source_id,"WITH fixture(v) AS (SELECT 1.5) SELECT "+typedProjection(["v"])+" FROM fixture"));
 assert.throws(()=>fingerprint(["v"],rejected));
 out.checks.source_typed_fixture=true;
 out.checks.unsupported_real_rejected=true;
 const before=summary(source);
 temp=await mkdtemp(join(tmpdir(),"eg-d1-qual-"));
 if(priorRun){
  stage="read_prior_native_restore";
  const former=listed.result.find(x=>x.name==="execution-guard-qual-"+priorRun+"-restore");
  const formerId=former?.uuid||former?.id;
  assert.ok(uuid.test(formerId)&&![production,preview,out.source_id].includes(formerId));
  const native=await read(formerId);
  out.checks.native_preserved=canonical(summary(native))===canonical(before);
  out.native_differences=source.tables.fixture.rows.map((row,i)=>{
   const other=native.tables.fixture.rows.find(r=>r[0][1]===row[0][1]);
   return !other||canonical(row)!==canonical(other)?i+1:null;
  }).filter(n=>n!==null);
  out.native_schema_match=native.domain.schema_sha256===source.domain.schema_sha256;
  stage="typed_snapshot";
  const snapshot=await readExactSnapshot(sql=>query(out.source_id,sql));
  const bytes=typedSqlDump(snapshot);
  assert.equal((await readExactSnapshot(sql=>query(out.source_id,sql))).sha256,snapshot.sha256,"stable fixture");
  out.export={method:"d1_query_snapshot_and_typed_sql",bytes:bytes.length,sha256:digest(bytes)};
  stage="create_preview_restore";
  out.restore_id=await create("restore");
  assert.ok(!JSON.stringify(settings.bindings).includes(out.restore_id));
  stage="typed_restore";
  await restore(out.restore_id,bytes);
  out.source_fingerprint=snapshot.sha256;
  out.restore_fingerprint=(await readExactSnapshot(sql=>query(out.restore_id,sql))).sha256;
  assert.equal(out.restore_fingerprint,out.source_fingerprint,"D1 restore differs from source");
  out.checks.typed_preserved=true;
 }else{
  stage="native_export";
  const native=await fetchDump(out.source_id);
  out.export={method:"cloudflare_native_export",bookmark:native.bookmark,bytes:native.bytes.length,sha256:digest(native.bytes)};
  assert.equal(canonical(summary(await read(out.source_id))),canonical(before),"source changed during export");
  stage="create_preview_restore";
  out.restore_id=await create("restore");
  assert.ok(!JSON.stringify(settings.bindings).includes(out.restore_id));
  stage="native_restore";
  await restore(out.restore_id,native.bytes);
  const restored=summary(await read(out.restore_id));
  out.checks.native_preserved=canonical(restored)===canonical(before);
  out.source_fingerprint=digest(canonical(before));
  out.restore_fingerprint=digest(canonical(restored));
  assert.ok(out.checks.native_preserved,"D1 restore differs from source");
 }
 const [integrity]=await query(out.restore_id,"PRAGMA quick_check");
 out.checks.integrity=integrity?.quick_check==="ok"&&(await query(out.restore_id,"PRAGMA foreign_key_check")).length===0;
 assert.equal(out.checks.integrity,true);
 out.status="PASS";
 await writeFile("preview-d1-evidence.json",JSON.stringify(out),{mode:0o600});
}catch(error){
 out.stage=stage;out.query_stage=error.stage??null;out.detail=error.detail??null;out.check=error.code==="ERR_ASSERTION"&&["complete projection","D1 restore differs from source","unverified D1 TEXT byte representation","catalog or result coverage changed","missing or duplicate column","invalid aggregate"].includes(error.message)?error.message:undefined;out.http=error.http??null;out.error_codes=error.codes??[];
 process.exitCode=1;
}finally{
 if(temp)await rm(temp,{recursive:true,force:true});
 console.log("EG_PREVIEW_BACKUP "+JSON.stringify(out));
}
