import {test} from 'node:test';
import assert from 'node:assert/strict';
import {OUTPUT_SCHEMAS,validOutput,structuredResult} from './administrative-output.mjs';
const sample=(s)=>{
 if(s.anyOf)return sample(s.anyOf[0]);if(s.enum)return s.enum[0];if(s.$ref)return null;
 if(s.type==='object')return Object.fromEntries((s.required||[]).map(k=>[k,sample(s.properties[k])]));
 if(s.type==='array')return [];if(s.type==='null')return null;if(s.type==='boolean')return true;if(s.type==='integer'||s.type==='number')return s.minimum??0;
 if(s.pattern){if(s.pattern.includes('T['))return '2026-12-02T00:00:00Z';if(s.pattern.includes('{8}'))return '00000000-0000-4000-8000-000000000000';if(s.pattern.includes('{40}'))return 'a'.repeat(40);if(s.pattern.includes('{64}'))return 'a'.repeat(64);return 'a';}
 return 'x'.repeat(s.minLength||0);
};
for(const [name,schema] of Object.entries(OUTPUT_SCHEMAS))test('strict output '+name,()=>{
 for(const variant of schema.anyOf??[schema]){
  const v=sample(variant);assert.ok(validOutput(name,v),JSON.stringify(v));
  const wire=structuredResult(name,v);assert.deepEqual(wire.structuredContent,JSON.parse(wire.content[0].text));
  assert.equal(validOutput(name,{...v,unexpected:'x'}),false);
  for(const k of variant.required){const b={...v};delete b[k];if(!(v.found===false&&k==='cancelled_now'))assert.equal(validOutput(name,b),false,`missing ${k}`);const wrong=k==='result'?'bad scalar':k==='details'?'bad scalar':{wrong:true};assert.equal(validOutput(name,{...v,[k]:wrong}),false,`wrong ${k}`);}
 }
});
test('safe integer, large strings, invalid success response, and errors',()=>{
 const base={status:'online',database:'online',persistence_probe:'verified',projects:0,workflows:1,tasks:2};
 assert.ok(validOutput('system_health',base));for(const tasks of [Infinity,NaN,-1,1.25,2**53,'1'])assert.equal(validOutput('system_health',{...base,tasks}),false);
 assert.equal(validOutput('checkpoint_get',{project:'a',found:true,revision:1,updated_at:'2026-12-02T00:00:00Z',value:'x'.repeat(8193)}),false);
 assert.equal(structuredResult('system_health',{}).isError,true);assert.equal(structuredResult('system_health',{error:'storage_error'},true).structuredContent,undefined);
});
test('deterministic malformed output fuzz and bounded dynamic JSON',()=>{
 let seed=1234567;const rnd=()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed;};
 const names=Object.keys(OUTPUT_SCHEMAS);assert.equal(names.length,39);
 for(let i=0;i<2000;i++){const name=names[rnd()%names.length],bad=[null,[],true,4,'invalid',{'__unexpected__':rnd()}][rnd()%6];assert.equal(validOutput(name,bad),false);}
});

test('recognized secret patterns fail closed without echo',()=>{
 const result=structuredResult('checkpoint_get',{project:'a',found:true,revision:1,updated_at:'2026-12-02T00:00:00Z',value:'ghp_'+'a'.repeat(30)});
 assert.equal(result.isError,true);assert.equal(result.structuredContent,undefined);assert.ok(!result.content[0].text.includes('ghp_'));
});
