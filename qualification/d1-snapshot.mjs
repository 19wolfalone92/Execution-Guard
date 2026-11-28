import assert from "node:assert/strict";
import {canonical,digest} from "./backup-evidence.mjs";

export const schemaSQL = `SELECT type,name,tbl_name,sql FROM main.sqlite_schema
 WHERE type IN ('table','index','trigger','view') AND name != '_cf_KV'
 AND (name NOT GLOB 'sqlite_*' OR name='sqlite_sequence') ORDER BY type,name`;

export function identifier(name){
 assert.ok(typeof name==="string"&&name.length>0&&!name.includes("\0"),"invalid identifier");
 return '"'+name.replaceAll('"','""')+'"';
}

export async function queryD1(call,id,sql,token){
 const response=await call("/d1/database/"+id+"/query",token,"POST",{sql});
 if(!response.ok||response.result?.length!==1||response.result[0].success!==true||!Array.isArray(response.result[0].results)){
  const error=Error("D1 query rejected");
  error.http=response.http;
  error.codes=response.errors;
  error.stage=sql.startsWith("PRAGMA")?"column_metadata":sql.startsWith("SELECT -1")?"aggregate":sql.includes("literal_bytes")?"text_bytes":"catalog_or_projection";
  error.detail=response.detail;
  throw error;
 }
 return response.result[0].results;
}

export async function verifyD1TextBytes(query){
 // Literal characters exercise the engine's TEXT encoding. Byte literals
 // exercise casts in both directions, including embedded NUL and invalid UTF-8.
 const [row,...extra]=await query(`SELECT hex(CAST('Aé€💡' AS BLOB)) AS literal_bytes,
 typeof(CAST(X'4100C3A980FF' AS TEXT)) AS storage_class,
 hex(CAST(CAST(X'4100C3A980FF' AS TEXT) AS BLOB)) AS round_trip,
 instr(CAST(CAST(X'4100C3A980FF' AS TEXT) AS BLOB),X'00') AS nul_offset`);
 assert.ok(!extra.length&&row?.literal_bytes==="41C3A9E282ACF09F92A1"&&row.storage_class==="text"&&row.round_trip==="4100C3A980FF"&&row.nul_offset===2,"unverified D1 TEXT byte representation");
}

export async function readCatalog(query){
 const schema=await query(schemaSQL);
 assert.ok(Array.isArray(schema)&&schema.length>0,"missing schema");
 const tables=[];
 for(const row of schema.filter(row=>row.type==="table")){
  const columns=await query("PRAGMA table_xinfo("+identifier(row.name)+")");
  assert.ok(columns.length&&columns.every((c,i)=>c.cid===i&&typeof c.name==="string"),"incomplete column metadata");
  tables.push({name:row.name,columns:columns.map(c=>c.name),metadata:columns});
 }
 assert.ok(tables.length,"missing tables");
 return {schema,tables,schemaHash:digest(canonical(schema))};
}

const types=["text","integer","real","blob","null"];
const sum=condition=>"CAST(COUNT(CASE WHEN "+condition+" THEN 1 END) AS TEXT)";
function exactCount(value){
 assert.ok(typeof value==="string"&&/^(0|[1-9][0-9]*)$/.test(value),"invalid aggregate");
 return BigInt(value);
}

export async function auditDataDomain(query){
 await verifyD1TextBytes(query);
 const catalog=await readCatalog(query);
 const columns=catalog.tables.flatMap(t=>t.columns.map(column=>({table:t.name,column})));
 const sqlColumns=columns.map(({table,column},i)=>{
  const col=identifier(column),t="typeof("+col+")";
  return `SELECT ${i} AS slot,CAST(COUNT(*) AS TEXT) AS rows,${types.map(type=>sum(t+"='"+type+"'")+' AS "'+type+'"').join(",")},${sum(t+"='text' AND instr(CAST("+col+" AS BLOB),X'00')>0")} AS nul_text,NULL AS schema_json FROM main.${identifier(table)}`;
 });
 // Every count and the catalog witness are evaluated in one SQLite statement
 // on the same snapshot. A changing Time Travel bookmark is reported separately.
 const schemaWitness=`SELECT -1 AS slot,NULL AS rows,NULL AS text,NULL AS integer,NULL AS real,NULL AS blob,NULL AS "null",NULL AS nul_text,
 json_group_array(json_array(type,name,tbl_name,sql)) AS schema_json FROM (${schemaSQL})`;
 const rows=await query([schemaWitness,...sqlColumns].join(" UNION ALL "));
 const witness=rows.find(row=>row.slot===-1);
 assert.ok(rows.length===columns.length+1&&catalog.schemaHash===digest(canonical(JSON.parse(witness?.schema_json).map(([type,name,tbl_name,sql])=>({type,name,tbl_name,sql})))),"catalog or result coverage changed");
 const resultTables=new Map();
 const totals=Object.fromEntries([...types,"nul_text"].map(type=>[type,0n]));
 for(const [i,{table,column}] of columns.entries()){
  const result=rows.filter(row=>row.slot===i);
  assert.equal(result.length,1,"missing or duplicate column");
  const [row]=result;
  const count=exactCount(row.rows);
  const metrics=Object.fromEntries([...types,"nul_text"].map(type=>[type,exactCount(row[type])]));
  assert.ok(types.reduce((total,type)=>total+metrics[type],0n)===count&&metrics.nul_text<=metrics.text,"storage-class coverage mismatch");
  const entry=resultTables.get(table)||{table,rows:row.rows,columns:[]};
  assert.equal(entry.rows,row.rows,"row counts differ within table");
  entry.columns.push({column,...Object.fromEntries(Object.entries(metrics).map(([type,value])=>[type,String(value)]))});
  resultTables.set(table,entry);
  for(const type of Object.keys(totals))totals[type]+=metrics[type];
 }
 return {schema_sha256:catalog.schemaHash,consistency:"one_sqlite_statement_with_catalog_witness",tables:[...resultTables.values()],totals:Object.fromEntries(Object.entries(totals).map(([type,value])=>[type,String(value)])),supported:totals.real===0n};
}
