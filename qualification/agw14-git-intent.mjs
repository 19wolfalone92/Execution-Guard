// Actual D1 emulator, controlled conditional-ref adapter. No real GitHub write.
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {Miniflare,createFetchMock} from 'miniflare';
import * as W from '../writer-witness.mjs';
import * as G from '../git-intent.mjs';
import {initializeFencedCheckpoint} from '../fenced-checkpoint.mjs';
const dir=mkdtempSync(join(tmpdir(),'agw14-git-'));
const opts=()=>{const mock=createFetchMock();mock.disableNetConnect();return {modules:true,script:"export default {fetch(){return new Response('fixture')}}",compatibilityDate:'2026-08-06',d1Databases:['DB'],d1Persist:join(dir,'d1'),fetchMock:mock}};
let mf=new Miniflare(opts()),db,pass=0;
const ok=(s,x)=>{assert.ok(x,s);pass++;console.log('AGW14_GIT_PASS '+s)};
const old='a'.repeat(40),next='b'.repeat(40),tree='c'.repeat(40),other='d'.repeat(40),repo='19wolfalone92/Execution-Guard',repository_id=1471469300,repository_node='fixture-node',ref='refs/heads/feature/administrative-gateway-agw1-20261202';
const policy={repo,repository_id,repository_node,ref,expected_head:old,target_head:next,target_tree:tree,approved:true};
const observed=(head=old)=>({repo,repository_id,repository_node,ref,head,tree:head===next?tree:'e'.repeat(40),parents:head===next?[old]:[]});
async function open(){await mf.ready;db=await mf.getD1Database('DB');}
async function lease(project){const k={owner:'336868992',project:'eg-fenced-git-'+project,executor:'client-a',task:'fixed-task',lease_id:'fixture-lease',expected_head:old,expected_revision:0};await W.provisionWriter(db,k,old,0);const a=await W.acquireWriter(db,k,1000,100);return {...k,generation:a.generation};}
async function throws(f){try{await f();return false}catch{return true}}
try{
 await open();await initializeFencedCheckpoint(db);await G.initializeGitIntent(db);
 const k=await lease('loss'),op='operation-1';
 ok('unapproved ref denied',!(await G.prepareGitIntent(db,k,op,{...policy,ref:'refs/heads/main'},1000)));
 ok('intent durable before external call',!!await G.prepareGitIntent(db,k,op,policy,1000));
 let posts=0,live=observed();
 const send=async input=>{posts++;assert.deepEqual(input.variables.input.refUpdates,[{name:ref,beforeOid:old,afterOid:next,force:false}]);assert.equal(input.variables.input.repositoryId,repository_node);live=observed(next);throw Error('lost response');};
 ok('unavailable provider leaves unsent intent',(await G.executeGitIntent(db,k,op,{clock:()=>1001,readRef:async()=>{throw Error('offline')},conditionalUpdate:send})).status==='UNSENT_UPSTREAM_UNAVAILABLE'&&posts===0);
 ok('changed HEAD blocks before claim',(await G.executeGitIntent(db,k,op,{clock:()=>1002,readRef:async()=>observed(other),conditionalUpdate:send})).status==='UNSENT_CONFLICT'&&posts===0);
 const racing=await Promise.all([G.executeGitIntent(db,k,op,{clock:()=>1003,readRef:async()=>observed(),conditionalUpdate:send}),G.executeGitIntent(db,k,op,{clock:()=>1003,readRef:async()=>observed(),conditionalUpdate:send})]);
 ok('one conditional mutation despite concurrent sender',posts===1&&racing.some(x=>x.status==='RECONCILE_REQUIRED'));
 ok('post lost response cannot be replayed',(await G.executeGitIntent(db,k,op,{clock:()=>1004,readRef:async()=>live,conditionalUpdate:send})).status==='RECONCILE_REQUIRED'&&posts===1);
 ok('old HEAD not proof of no side effect',(await G.reconcileGitIntent(db,k,op,async()=>observed())).status==='UNKNOWN_OLD_HEAD');
 ok('third party head quarantined',(await G.reconcileGitIntent(db,k,op,async()=>observed(other))).status==='QUARANTINED_CONFLICT');
 ok('expired lease still blocks takeover',await throws(()=>W.acquireWriter(db,{...k,executor:'client-b',lease_id:'new-lease'},1200,100)));
 ok('unresolved external intent blocks checkpoint',await throws(()=>W.commitWriterResult(db,k,1050,'unsafe-commit',old,'bad')));
 await mf.dispose();mf=new Miniflare(opts());await open();
 ok('provider success survives D1 outage/restart',(await G.reconcileGitIntent(db,k,op,async()=>live)).status==='RECONCILED');
 const ck=await db.prepare('SELECT revision,value FROM eg_checkpoints WHERE owner=? AND project=?').bind(k.owner,k.project).first();
 ok('reconciled HEAD and receipt projected atomically',ck.revision===1&&JSON.parse(ck.value).after===next);
 ok('duplicate reconciliation no mutation',(await G.reconcileGitIntent(db,k,op,async()=>assert.fail('duplicate read must not contact provider'))).status==='RECONCILED'&&posts===1);
 ok('new generation only after reconciliation',!!await W.acquireWriter(db,{...k,executor:'client-b',lease_id:'new-lease',expected_head:next,expected_revision:1},1201,100));
 const e=await lease('expired');await G.prepareGitIntent(db,e,'expired-op',policy,1000);
 ok('lease expired before send blocks mutation',(await G.executeGitIntent(db,e,'expired-op',{clock:()=>1100,readRef:async()=>observed(),conditionalUpdate:send})).status==='DENIED'&&posts===1);
 ok('expired unclaimed intent may be atomically aborted',!!await G.abortExpiredUnsent(db,e,'expired-op',1100));
 ok('expired unclaimed abort permits takeover',!!await W.acquireWriter(db,{...e,executor:'client-b',lease_id:'second-expired'},1101,100));
 const z=await lease('expiry-during-send');await G.prepareGitIntent(db,z,'late-op',policy,1000);
 let latePosts=0;
 const late=await G.executeGitIntent(db,z,'late-op',{clock:()=>1099,readRef:async()=>observed(),conditionalUpdate:async x=>{latePosts++;assert.equal(x.variables.input.refUpdates[0].beforeOid,old);throw Error('fixture send after expiry unknown');}});
 ok('expiry during external operation cannot rearm claim',late.status==='RECONCILE_REQUIRED'&&latePosts===1&&!(await G.abortExpiredUnsent(db,z,'late-op',1200)));
 ok('ambiguous consumed operation retains lock',await throws(()=>W.acquireWriter(db,{...z,executor:'client-b',lease_id:'late-takeover'},1201,100)));
 const a=await lease('abort');await G.prepareGitIntent(db,a,'abort-op',policy,1000);
 ok('only unclaimed intent can be aborted',!!await G.abortUnsentGitIntent(db,a,'abort-op',1001));
 ok('aborted intent never sends',(await G.executeGitIntent(db,a,'abort-op',{clock:()=>1002,readRef:async()=>observed(),conditionalUpdate:send})).status==='RECONCILE_REQUIRED'&&posts===1);
 console.log('AGW14_GIT_TOTAL='+pass);
}finally{await mf?.dispose();rmSync(dir,{recursive:true,force:true});}
