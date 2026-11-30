import assert from "node:assert/strict";
import {cf,query,unboundRestore} from "./production-backup.mjs";
import {readExactSnapshot} from "./d1-snapshot.mjs";
const id="0488c09a-f2e7-4205-b7fc-f769d84b2036";
const out={status:"BLOCKED",temporary_test_id:id};
try{
 assert.equal(process.env.GITHUB_REPOSITORY,"19wolfalone92/Execution-Guard");
 assert.equal(process.env.GITHUB_REF,"refs/heads/release/eg060-controlled");
 const databases=await cf("/d1/database?per_page=100");
 assert.ok(databases.ok&&Array.isArray(databases.result));
 out.count=databases.info?.total_count??databases.result.length;
 if(out.count>=10){
  const db=databases.result.find(x=>(x.uuid||x.id)===id);
  assert.ok(db?.name==="execution-guard-qual-46183928619-source","exact abandoned fixture identity");
  await unboundRestore(id);
  const snapshot=await readExactSnapshot(sql=>query(id,sql));
  assert.equal(snapshot.sha256,"bbdd7e30c863d7588d563d5137690ba391b2c659504d4aa495f12babd1a1f990","synthetic contents");
  out.synthetic_sha256=snapshot.sha256;
  const result=await cf("/d1/database/"+id,process.env.CLOUDFLARE_MANAGEMENT_TOKEN,"DELETE");
  assert.ok(result.ok,"temporary fixture cleanup");
  out.deleted_abandoned_fixture=true;
 }
 out.status="PASS";
}catch(e){out.failure=e.name;process.exitCode=1;}
console.log("EG_TEMPORARY_D1_CLEANUP "+JSON.stringify(out));
