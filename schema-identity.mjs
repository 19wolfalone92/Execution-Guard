// AGW15 strict SQL-definition identity. Conservative lexical normalization:
// whitespace outside quoted literals, case of unquoted tokens, and CREATE IF
// NOT EXISTS only. NOT a semantic-equivalence parser; false negatives fail closed.
import {createHash} from 'node:crypto';
const hash=s=>createHash('sha256').update(s).digest('hex');
export function sqlIdentity(sql){
 if(typeof sql!=='string'||sql.length>200000)throw Error('invalid_schema_sql');
 const tokens=sql.match(/'(?:''|[^'])*'|"(?:""|[^"])*"|\x60(?:\x60\x60|[^\x60])*\x60|\[[^\]]*\]|[A-Za-z_][A-Za-z_0-9]*|[0-9]+|[^\s]/g)??[];
 const out=tokens.map(x=>/^[A-Za-z_]/.test(x)?x.toLowerCase():x);
 const i=out[1]==='unique'?3:2;
 if(out[0]==='create'&&out.slice(i,i+3).join(' ')==='if not exists')out.splice(i,3);
 while(out.at(-1)===';')out.pop();
 return JSON.stringify(out);
}
function spec(ddl){
 const m=/^CREATE\s+(?:UNIQUE\s+)?(TABLE|INDEX|TRIGGER)\s+(?:IF\s+NOT\s+EXISTS\s+)?([a-z0-9_]+)/i.exec(ddl);
 if(!m)throw Error('invalid_expected_ddl');
 return {type:m[1].toLowerCase(),name:m[2],sql:sqlIdentity(ddl)};
}
const digest=rows=>hash(JSON.stringify([...rows].sort((a,b)=>a.name.localeCompare(b.name)).map(r=>[r.type,r.name,r.sql])));
export async function inspectSchema(db,ddl,{partial=false,optional=[],prefixes=[]}={}){
 try{
 const required=ddl.map(spec), extras=optional.map(spec),expected=new Map([...required,...extras].map(r=>[r.name,r]));
 if(expected.size!==required.length+extras.length)throw Error('duplicate_expected_schema');
 const tables=new Set([...required,...extras].filter(r=>r.type==='table').map(r=>r.name));
 // Bound catalog scanning; avoid silently ignoring unexpected triggers on any
 // protected table. Autoindices derive from the exact table DDL.
 const result=await db.prepare("SELECT type,name,tbl_name,sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY name LIMIT 257").bind().all();
 const rows=result.results;if(!Array.isArray(rows)||rows.length>256)return {ok:false,reason:'catalog_limit'};
 const scoped=rows.filter(r=>expected.has(r.name)||tables.has(r.tbl_name)||prefixes.some(p=>r.name.startsWith(p)));
 const mismatched=[],unexpected=[],missing=[];
 for(const r of scoped){const e=expected.get(r.name);if(!e){unexpected.push(r.name);continue;}if(r.type!==e.type||sqlIdentity(r.sql)!==e.sql)mismatched.push(r.name);}
 const seen=new Set(scoped.map(r=>r.name));
 for(const r of required)if(!seen.has(r.name))missing.push(r.name);
 return {ok:mismatched.length===0&&unexpected.length===0&&(partial||missing.length===0),missing,mismatched,unexpected,expected_sha256:digest(required),observed_sha256:digest(scoped.map(r=>({type:r.type,name:r.name,sql:sqlIdentity(r.sql)}))),object_count:scoped.length,rows_read:result.meta?.rows_read??null};
 }catch{return {ok:false,reason:'catalog_unavailable_or_invalid'};}
}
