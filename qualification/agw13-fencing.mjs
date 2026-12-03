// Real workerd D1 emulator, two separate primary session handles, restart.
// Fixed synthetic fixture only; no external I/O or production credentials.
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {Miniflare,createFetchMock} from 'miniflare';
import * as W from '../writer-witness.mjs';
const dir=mkdtempSync(join(tmpdir(),'agw13-fence-'));
const opts=()=>{const mock=createFetchMock();mock.disableNetConnect();return {modules:true,script:"export default {fetch(){return new Response('fixture')}}",compatibilityDate:'2026-08-06',d1Databases:['DB'],d1Persist:join(dir,'d1'),fetchMock:mock}};
const k={owner:'fixture-owner',project:'fixture-project'}, h='a'.repeat(40), next='b'.repeat(40);
const c=(executor,lease_id,expected_head=h,expected_revision=0)=>({...k,executor,task:'fixture-task',lease_id,expected_head,expected_revision});
let mf=new Miniflare(opts()),pass=0;
const ok=(label,condition)=>{assert.ok(condition,label);pass++;console.log('AGW13_FENCE_PASS '+label)};
try{
 await mf.ready;let raw=await mf.getD1Database('DB'), a=raw.withSession('first-primary'), b=raw.withSession('first-primary');
 await W.initializeWriterWitness(a);
 ok('provision once',!!await W.provisionWriter(a,k,h,0)&&!(await W.provisionWriter(b,k,next,99)));
 const ca=c('client-a','lease-a'),cb=c('client-b','lease-b');
 const race=await Promise.all([W.acquireWriter(a,ca,1000,100),W.acquireWriter(b,cb,1000,100)]);
 ok('one concurrent winner',race.filter(Boolean).length===1);
 const first=race.find(Boolean),win={...(first.executor==='client-a'?ca:cb),generation:first.generation};
 const loser=first.executor==='client-a'?cb:ca;
 ok('held lease denies second claimant',!(await W.acquireWriter(b,loser,1050,100)));
 const renewed=await W.heartbeatWriter(a,win,1050,100);
 ok('heartbeat extends expiry',renewed?.expires===1150);
 ok('revoked or forged holder cannot renew',!(await W.heartbeatWriter(b,{...win,executor:loser.executor},1060,100)));
 ok('trusted revoke',!!await W.revokeWriter(a,win,1060));
 ok('revocation blocks stale commit',(await W.commitWriterResult(b,win,1061,'delivery-old',next,'42')).status==='DENIED');
 const second=await W.acquireWriter(b,loser,1061,100),two={...loser,generation:second.generation};
 ok('monotonic generation',second.generation===first.generation+1);
 ok('expired lease denies heartbeat and write',!(await W.heartbeatWriter(b,two,1161,100))&&(await W.commitWriterResult(b,two,1161,'delivery-expired',next,'42')).status==='DENIED');
 const third=await W.acquireWriter(a,c('client-c','lease-c'),1162,100),three={...c('client-c','lease-c'),generation:third.generation};
 ok('takeover after expiry',third.generation===second.generation+1);
 await mf.dispose();mf=new Miniflare(opts());await mf.ready;raw=await mf.getD1Database('DB');a=raw.withSession('first-primary');b=raw.withSession('first-primary');
 ok('restart durable active generation',(await W.readWriter(a,k)).generation===third.generation);
 ok('old generation denied after restart',(await W.commitWriterResult(b,two,1170,'delivery-old2',next,'42')).status==='DENIED');
 ok('wrong expected HEAD denied',(await W.commitWriterResult(b,{...three,expected_head:next},1170,'delivery-wrong',next,'42')).status==='DENIED');
 const deliveries=await Promise.all([W.commitWriterResult(a,three,1170,'delivery-1',next,'42'),W.commitWriterResult(b,three,1170,'delivery-1',next,'42')]);
 ok('one commit one exact dedup',deliveries.map(x=>x.status).sort().join(',')==='COMMITTED,DEDUPLICATED');
 ok('conflicting duplicate denied',(await W.commitWriterResult(a,three,1171,'delivery-1',next,'43')).status==='DENIED');
 const fresh=c('client-d','lease-d',next,1),four=await W.acquireWriter(b,fresh,1172,100);
 ok('new generation and revision',four?.generation===third.generation+1&&four.revision===1);
 ok('old exact receipt read-only',(await W.commitWriterResult(a,three,1173,'delivery-1',next,'42')).status==='DEDUPLICATED'&&(await W.readWriter(b,k)).generation===four.generation);
 ok('stale writer cannot deliver new result',(await W.commitWriterResult(a,three,1173,'delivery-late',h,'42')).status==='DENIED');
 const receipts=await raw.prepare('SELECT count(*) n FROM eg_writer_receipt').first(),audit=await raw.prepare('SELECT event,generation,revision FROM eg_writer_audit ORDER BY seq').all();
 ok('atomic receipt and audit',receipts.n===1&&audit.results.filter(x=>x.event==='commit').length===1);
 await mf.dispose();mf=null;
 let denied=false;try{await W.commitWriterResult(b,{...fresh,generation:four.generation},1174,'delivery-offline',h,'42')}catch{denied=true}
 ok('offline failure propagates, no external fallback',denied);
 console.log('AGW13_FENCE_TOTAL='+pass);
}finally{await mf?.dispose();rmSync(dir,{recursive:true,force:true});}
