import assert from "node:assert/strict";
import {canonical,digest,fingerprint,typedProjection} from "./backup-evidence.mjs";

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
  error.stage=sql.startsWith("PRAGMA")?"column_metadata":sql.includes("AS schema_json")?"aggregate":sql.includes("literal_bytes")?"text_bytes":"catalog_or_projection";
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
 const expressions=catalog.tables.map(({name,columns},i)=>{
  const perColumn=columns.map(column=>{
   const col=identifier(column),type="typeof("+col+")";
   const counts=types.map(value=>sum(type+"='"+value+"'"));
   counts.push(sum(type+"='text' AND instr(CAST("+col+" AS BLOB),X'00')>0"));
   return "json_array("+counts.join(",")+")";
  });
  return `(SELECT json_array(CAST(COUNT(*) AS TEXT),json_array(${perColumn.join(",")})) FROM main.${identifier(name)}) AS t${i}`;
 });
 // The schema and every aggregate share one SQLite statement snapshot.
 const schemaWitness=`(SELECT json_group_array(json_array(type,name,tbl_name,sql)) FROM (${schemaSQL})) AS schema_json`;
 const [row,...extra]=await query("SELECT "+[schemaWitness,...expressions].join(","));
 assert.ok(row&&!extra.length&&Object.keys(row).length===catalog.tables.length+1&&catalog.schemaHash===digest(canonical(JSON.parse(row.schema_json).map(([type,name,tbl_name,sql])=>({type,name,tbl_name,sql})))),"catalog or result coverage changed");
 const totals=Object.fromEntries([...types,"nul_text"].map(type=>[type,0n]));
 const tables=catalog.tables.map(({name,columns},i)=>{
  const [rows,aggregates]=JSON.parse(row["t"+i]);
  const count=exactCount(rows);
  assert.equal(aggregates.length,columns.length,"column coverage");
  return {table:name,rows,columns:columns.map((column,j)=>{
   assert.equal(aggregates[j].length,6,"aggregate shape");
   const metrics=Object.fromEntries(Object.keys(totals).map((type,k)=>[type,exactCount(aggregates[j][k])]));
   assert.ok(types.reduce((total,type)=>total+metrics[type],0n)===count&&metrics.nul_text<=metrics.text,"storage-class coverage mismatch");
   for(const type of Object.keys(totals))totals[type]+=metrics[type];
   return {column,...Object.fromEntries(Object.entries(metrics).map(([type,value])=>[type,String(value)]))};
  })};
 });
 return {schema_sha256:catalog.schemaHash,consistency:"one_sqlite_statement_with_catalog_witness",tables,totals:Object.fromEntries(Object.entries(totals).map(([type,value])=>[type,String(value)])),supported:totals.real===0n};
}

function schemaWitness(){
 return `(SELECT json_group_array(json_array(type,name,tbl_name,sql)) FROM (${schemaSQL})) AS schema_json`;
}
function observedSchema(row){
 return digest(canonical(JSON.parse(row.schema_json).map(([type,name,tbl_name,sql])=>({type,name,tbl_name,sql}))));
}

export async function readExactSnapshot(query){
 await verifyD1TextBytes(query);
 const catalog=await readCatalog(query);
 assert.ok(!catalog.schema.some(row=>row.type==="table"&&/^CREATE\s+VIRTUAL\s+TABLE/i.test(row.sql||"")),"virtual table");
 const expressions=catalog.tables.map(({name,columns,metadata},i)=>{
  assert.ok(metadata.every(column=>[0,2,3].includes(column.hidden)),"unsupported hidden column");
  const aliases=columns.flatMap((_,j)=>["t"+j,"v"+j]);
  // The scheduler uses rowid order as definition order for workflow steps.
  const order=name==="eg_workflow_steps"?" ORDER BY rowid":"";
  const projected=`SELECT ${typedProjection(columns)} FROM main.${identifier(name)}${order}`;
  return `(SELECT json_array(CAST(COUNT(*) AS TEXT),json_group_array(json_array(${aliases.join(",")}))) FROM (${projected})) AS t${i}`;
 });
 const [row,...extra]=await query("SELECT "+[schemaWitness(),...expressions].join(","));
 assert.ok(row&&!extra.length&&Object.keys(row).length===catalog.tables.length+1&&observedSchema(row)===catalog.schemaHash,"snapshot schema or coverage");
 const records=catalog.tables.map(({name,columns},i)=>{
  const [count,encoded]=JSON.parse(row["t"+i]);
  assert.equal(exactCount(count),BigInt(encoded.length),"snapshot row coverage");
  const rows=encoded.map(values=>{
   assert.equal(values.length,columns.length*2);
   return columns.map((_,j)=>[values[j*2],values[j*2+1]]);
  });
  const fp=fingerprint(columns,rows);
  if(name==="eg_workflow_steps")fp.order_sha256=digest(canonical(rows));
  return [name,{rows,fp}];
 });
 const tables=Object.fromEntries(records.map(([name,value])=>[name,value.fp]));
 return {catalog,records:Object.fromEntries(records),tables,sha256:digest(canonical({schema:catalog.schemaHash,tables}))};
}

function sqlLiteral([type,value]){
 if(type==="null")return "NULL";
 if(type==="integer")return value;
 if(type==="blob")return "X'"+value+"'";
 assert.equal(type,"text");
 return "CAST(X'"+value+"' AS TEXT)";
}

// Only used on a snapshot whose row and storage-class coverage passed.
export function typedSqlDump(snapshot){
 const {catalog,records}=snapshot;
 const tables=catalog.schema.filter(r=>r.type==="table"&&r.name!=="sqlite_sequence");
 const secondary=catalog.schema.filter(r=>r.type!=="table"&&r.sql!==null);
 const sql=["PRAGMA defer_foreign_keys=ON",...tables.map(r=>r.sql)];
 for(const {name,metadata} of catalog.tables){
  const record=records[name];
  const columns=metadata.map((column,i)=>({name:column.name,i,hidden:column.hidden})).filter(c=>c.hidden===0);
  assert.ok(columns.length,"no writable columns");
  if(name==="sqlite_sequence")sql.push("DELETE FROM sqlite_sequence");
  for(const row of record.rows){
   sql.push("INSERT INTO "+identifier(name)+"("+columns.map(c=>identifier(c.name)).join(",")+") VALUES("+columns.map(c=>sqlLiteral(row[c.i])).join(",")+")");
  }
 }
 return Buffer.from([...sql,...secondary.map(r=>r.sql)].join(";\n")+";\n");
}
