import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {mkdtemp,writeFile,rm,readFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {spawnSync} from "node:child_process";
import {canonical,deploymentMetadata,digest} from "./backup-evidence.mjs";
import {queryD1,readExactSnapshot,typedSqlDump} from "./d1-snapshot.mjs";
import {actions,branch,repo,repositoryId,isCommit,verifiedPreviewBackup} from "./actions-evidence.mjs";

export const sourceId="e7699170-b634-48ce-a3b0-733aedb9b898";
export const previewId="657131f8-b0f4-47f3-ab3d-91840843f2db";
export const triggerId="9ee2b6ad-e77b-48ce-833c-5bbcd9f4af83";
export const maxSqlBytes=16*1024*1024;
export const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const account=process.env.CLOUDFLARE_ACCOUNT_ID;
const read=process.env.CLOUDFLARE_API_TOKEN,manage=process.env.CLOUDFLARE_MANAGEMENT_TOKEN;

export function fixedEnvironment(){
 assert.equal(process.env.GITHUB_REPOSITORY,repo);
 assert.equal(process.env.GITHUB_REF,"refs/heads/"+branch);
 assert.equal(account,"04b45c9393f4e12159c6b8118ec54791");
 assert.ok(read&&isCommit(process.env.GITHUB_SHA));
}
export async function cf(path,token=read,method="GET",body){
 const r=await fetch("https://api.cloudflare.com/client/v4/accounts/"+account+path,{
  method,headers:{Authorization:"Bearer "+token,...(body?{"Content-Type":"application/json"}:{})},
  ...(body?{body:JSON.stringify(body)}:{}),redirect:"error",signal:AbortSignal.timeout(30000)
 });
 const j=await r.json().catch(()=>null);
 return {http:r.status,ok:r.ok&&j?.success===true,result:j?.result,errors:(j?.errors||[]).map(e=>e.code).filter(Number.isInteger),info:j?.result_info};
}
export async function deployment(){
 const r=await cf("/workers/scripts/execution-guard/deployments");
 const deployments=(r.result?.deployments||[]).slice(0,1).map(d=>({id:d.id,versions:d.versions.map(v=>({id:v.version_id,percentage:v.percentage}))}));
 assert.ok(r.ok&&deploymentMetadata(deployments),"deployment identity");
 return deployments;
}
export async function databaseIdentity(id,name){
 assert.ok(uuid.test(id));
 const r=await cf("/d1/database/"+id);
 assert.ok(r.ok&&(r.result.uuid||r.result.id)===id&&r.result.name===name,"database identity");
 return r.result;
}
export async function unboundRestore(id){
 assert.ok(uuid.test(id)&&![sourceId,previewId].includes(id));
 const configured=JSON.parse(await readFile("wrangler.jsonc","utf8"));
 assert.equal(configured.d1_databases?.[0]?.database_id,sourceId);
 assert.equal(configured.previews?.d1_databases?.[0]?.database_id,previewId);
 const settings=await cf("/workers/scripts/execution-guard/settings");
 assert.ok(settings.ok&&Array.isArray(settings.result?.bindings)&&!JSON.stringify(settings.result.bindings).includes(id),"restore is bound");
}
export const query=(id,sql,token=read)=>{
 assert.match(id,uuid);
 return queryD1(cf,id,sql,token);
};
export async function currentBookmark(){
 const r=await cf("/d1/database/"+sourceId+"/time_travel/bookmark");
 assert.ok(r.ok&&typeof r.result?.bookmark==="string"&&r.result.bookmark.length>0,"source bookmark");
 return r.result.bookmark;
}
export const snapshotSummary=snapshot=>({sha256:snapshot.sha256,schema_sha256:snapshot.catalog.schemaHash,tables:snapshot.tables});
async function controlledTrigger(){
 const workers=await cf("/workers/scripts");
 const tag=workers.result?.find(x=>x.id==="execution-guard")?.tag;
 assert.ok(workers.ok&&typeof tag==="string"&&/^[a-f0-9-]{32,36}$/.test(tag));
 const r=await cf("/builds/workers/"+tag+"/triggers",manage);
 const trigger=r.result?.find(t=>t.trigger_uuid===triggerId);
 assert.ok(r.ok&&trigger?.deploy_command==="npx wrangler versions upload"&&JSON.stringify(trigger.branch_includes)===JSON.stringify(["main"]),"production trigger");
}

async function nativeExport(token){
 let bookmark;
 for(let i=0;i<30;i++){
  const r=await cf("/d1/database/"+sourceId+"/export",token,"POST",{output_format:"polling",...(bookmark?{current_bookmark:bookmark}:{})});
  if(!r.ok)throw Object.assign(Error("native export"),{http:r.http,codes:r.errors});
  const x=r.result;
  assert.ok(typeof x?.at_bookmark==="string"&&x.at_bookmark&&(!bookmark||bookmark===x.at_bookmark)&&x.status!=="error","export snapshot identity");
  bookmark=x.at_bookmark;
  if(x.status!=="complete"){
   await new Promise(resolve=>setTimeout(resolve,1500));
   continue;
  }
  const url=new URL(x.result.signed_url);
  assert.ok(url.protocol==="https:"&&!url.username&&!url.password,"signed export URL");
  const download=await fetch(url,{redirect:"error",signal:AbortSignal.timeout(30000)});
  assert.ok(download.ok&&download.body);
  const chunks=[];let bytes=0;
  for await(const chunk of download.body){
   bytes+=chunk.length;
   assert.ok(bytes<=maxSqlBytes,"export size");
   chunks.push(chunk);
  }
  assert.ok(bytes>0);
  return {sql:Buffer.concat(chunks),bookmark};
 }
 throw Error("export polling limit");
}
async function localRestore(sql){
 const database=new DatabaseSync(":memory:",{allowExtension:false});
 try{
  database.exec(new TextDecoder("utf-8",{fatal:true}).decode(sql));
  assert.equal(database.prepare("PRAGMA integrity_check").get().integrity_check,"ok");
  assert.equal(database.prepare("PRAGMA foreign_key_check").all().length,0);
  return snapshotSummary(await readExactSnapshot(sql=>database.prepare(sql).all()));
 }finally{database.close();}
}
export async function checkRemoteIntegrity(id,token){
 const [integrity]=await query(id,"PRAGMA quick_check",token);
 assert.ok(integrity?.quick_check==="ok"&&(await query(id,"PRAGMA foreign_key_check",token)).length===0,"restored integrity");
}
async function importIsolated(id,name,sql,token){
 await unboundRestore(id);
 const temp=await mkdtemp(join(tmpdir(),"eg-verified-backup-"));
 try{
  const file=join(temp,"backup.sql"), config=join(temp,"wrangler.json");
  await writeFile(file,sql,{mode:0o600});
  await writeFile(config,JSON.stringify({name:"execution-guard-only-restore",compatibility_date:"2026-11-25",
   d1_databases:[{binding:"RESTORE_DB",database_name:name,database_id:id}]}),{mode:0o600});
  const result=spawnSync("./node_modules/.bin/wrangler",["d1","execute","RESTORE_DB","--remote","--file",file,"--yes","--config",config],{
   encoding:"utf8",timeout:120000,maxBuffer:1024*1024,env:{PATH:process.env.PATH,HOME:process.env.HOME,CI:"true",CLOUDFLARE_ACCOUNT_ID:account,CLOUDFLARE_API_TOKEN:token,WRANGLER_SEND_METRICS:"false"}
  });
  assert.equal(result.status,0,"isolated import");
 }finally{await rm(temp,{recursive:true,force:true});}
}

async function produce(){
 const sha=process.env.GITHUB_SHA,run=process.env.GITHUB_RUN_ID,token=process.env.CLOUDFLARE_D1_BACKUP_TOKEN||manage;
 const out={status:"BLOCKED",sha,run,source:sourceId,repository_id:repositoryId};
 let stage="identity";
 try{
  fixedEnvironment();
  assert.ok(/^[0-9]+$/.test(run||"")&&token&&manage);
  if(process.env.EG_PRODUCTION_BACKUP_QUALIFIED_SHA)assert.equal(process.env.EG_PRODUCTION_BACKUP_QUALIFIED_SHA,sha);
  stage="preview_provenance";
  const api=actions(process.env.GITHUB_TOKEN);
  out.preview=await verifiedPreviewBackup(api,sha,Number(process.env.EG_PREVIEW_BACKUP_RUN));
  stage="source_identity";
  const source=await databaseIdentity(sourceId,"execution-guard-db");
  assert.ok(Number.isSafeInteger(source.file_size)&&source.file_size>0&&source.file_size<=maxSqlBytes,"source size");
  const list=await cf("/d1/database?per_page=100");
  assert.ok(list.ok&&Array.isArray(list.result)&&(list.info?.total_count??list.result.length)<10,"database quota");
  out.production_before=await deployment();
  await controlledTrigger();
  out.timestamp=new Date().toISOString();
  out.bookmark_before=await currentBookmark();
  stage="source_exact_snapshot";
  const snapshot=await readExactSnapshot(sql=>query(sourceId,sql));
  out.source_snapshot=snapshotSummary(snapshot);
  stage="full_export";
  const native=await nativeExport(token);
  out.native={bookmark:native.bookmark,sha256:digest(native.sql),bytes:native.sql.length};
  const after=await readExactSnapshot(sql=>query(sourceId,sql));
  out.bookmark_after=await currentBookmark();
  assert.equal(after.sha256,snapshot.sha256,"source changed across export");
  stage="local_restore";
  let nativeRestored;
  try{nativeRestored=await localRestore(native.sql);}catch{/* The qualified typed snapshot supplies the fallback. */}
  out.native.exact=nativeRestored?.sha256===snapshot.sha256;
  const sql=out.native.exact?native.sql:typedSqlDump(snapshot);
  assert.ok(sql.length>0&&sql.length<=maxSqlBytes);
  out.backup={method:out.native.exact?"cloudflare_native_export":"d1_query_snapshot_and_typed_sql",sha256:digest(sql),bytes:sql.length};
  out.dump_snapshot=await localRestore(sql);
  assert.equal(out.dump_snapshot.sha256,snapshot.sha256,"local restore differs");
  stage="isolated_restore";
  const name="execution-guard-backup-"+run;
  assert.ok(!list.result.some(x=>x.name===name),"unique restore name");
  const created=await cf("/d1/database",token,"POST",{name});
  const id=created.result?.uuid||created.result?.id;
  assert.ok(created.ok&&created.result?.name===name&&uuid.test(id)&&![sourceId,previewId].includes(id));
  out.restore_id=id;
  await databaseIdentity(id,name);
  await importIsolated(id,name,sql,token);
  out.restore_snapshot=snapshotSummary(await readExactSnapshot(sql=>query(id,sql)));
  assert.equal(out.restore_snapshot.sha256,snapshot.sha256,"D1 restore differs");
  await checkRemoteIntegrity(id);
  await unboundRestore(id);
  stage="deployment_check";
  out.production_after=await deployment();
  assert.equal(canonical(out.production_after),canonical(out.production_before));
  out.status="PARTIAL";
  out.reason="independent_provenance_not_verified";
  out.roundtrip_complete=true;
  out.completed_at=new Date().toISOString();
  await writeFile("backup-evidence.json",JSON.stringify(out),{mode:0o600});
 }catch(e){
  out.stage=stage;out.http=e.http??null;out.error_codes=e.codes??[];out.query_stage=e.stage??null;
  if(stage==="preview_provenance"){const reason=e.message?.split("\n")[0];out.provenance_error=/^[A-Za-z0-9 _-]{1,100}$/.test(reason)?reason:e.name;out.operation=e.operation;}
  process.exitCode=1;
 }
 console.log("EG_BACKUP_PREFLIGHT "+JSON.stringify(out));
}
if(process.argv[1]?.endsWith("/production-backup.mjs"))await produce();
