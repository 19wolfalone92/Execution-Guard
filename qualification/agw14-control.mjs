import assert from 'node:assert/strict';
import {generateKeyPairSync,sign,verify as verifySignature,randomUUID} from 'node:crypto';
import * as L from '../cloud-dispatch-ledger.mjs';
import * as P from '../cloud-machine-pilot.mjs';
const now=Date.now(), sec=Math.floor(now/1000), clock=()=>now;
const repo='19wolfalone92/Execution-Guard', ref='feature/administrative-gateway-agw1-20261202', workflow='.github/workflows/cloud-machine-pilot.yml', api='https://api.github.com/repos/'+repo, issuer='https://token.actions.githubusercontent.com', jwks=issuer+'/.well-known/jwks';
const owner='336868992',project='execution-guard-admin-gateway',rid=1471469300;
const policy={head:'a'.repeat(40),tree:'b'.repeat(40),workflow_id:999,actor_id:'12345',approved_until_ms:now+240000,billing_verified_until_ms:now+240000};
const {publicKey,privateKey}=generateKeyPairSync('rsa',{modulusLength:2048});
const other=generateKeyPairSync('rsa',{modulusLength:2048});
const key={...publicKey.export({format:'jwk'}),kid:'fixture-key',alg:'RS256',use:'sig'};
const credential={token:'ghs_fixture_machine_token_never_real',expires_ms:now+240000};
const app={app_id:555,installation_id:888,private_key_pem:privateKey.export({format:'pem',type:'pkcs1'}).toString()};
const appURL='https://api.github.com/app/installations/888';
const perms={actions:'write',contents:'read',metadata:'read'};
const resource=Object.fromEntries(L.RESOURCES.map(k=>[k,k==='cost_microusd'||k==='artifact_bytes'?0:k==='slots'?1:k==='wall_ms'?120000:k==='github_requests'?80:k==='d1_writes'?128:k==='d1_reads'?4096:10]));
function fixtureBody(){return {attempt_id:randomUUID(),generation:1,fence:'c'.repeat(64),run_id:123};}
function claims(body){return {iss:issuer,aud:P.pilotAudience(body),sub:'repo:'+repo+':ref:refs/heads/'+ref,repository:repo,repository_id:String(rid),repository_owner_id:owner,event_name:'workflow_dispatch',ref:'refs/heads/'+ref,ref_type:'branch',sha:policy.head,workflow_ref:repo+'/'+workflow+'@refs/heads/'+ref,workflow_sha:policy.head,runner_environment:'github-hosted',run_id:String(body.run_id),run_attempt:'1',actor_id:policy.actor_id,jti:'fixture-jti',iat:sec-1,nbf:sec-1,exp:sec+120};}
const b64=x=>Buffer.from(JSON.stringify(x)).toString('base64url');
function jwt(body,changes={},headerChanges={},priv=privateKey){const h=b64({alg:'RS256',kid:key.kid,typ:'JWT',...headerChanges}),c=b64({...claims(body),...changes});return h+'.'+c+'.'+sign('RSA-SHA256',Buffer.from(h+'.'+c),priv).toString('base64url');}
const json=(value,options={})=>Response.json(value,options);
async function keyfetch(url,opt){assert.equal(url,jwks);assert.equal(opt.redirect,'manual');assert.equal(opt.headers.Authorization,undefined);return json({keys:[key]});}
const verify=(t,b,opts={})=>P.verifyPilotJWT(t,b,opts.policy??policy,opts.now??now,opts.fetcher??keyfetch);
function body(a){return {attempt_id:a.attempt_id,generation:a.generation,fence:a.fence,run_id:123};}
function run(a,over={}){return {id:123,run_attempt:1,repository:{id:rid},head_repository:{id:rid},actor:{id:Number(policy.actor_id),type:'Bot'},triggering_actor:{id:Number(policy.actor_id),type:'Bot'},workflow_id:policy.workflow_id,path:workflow,event:'workflow_dispatch',head_branch:ref,head_sha:policy.head,display_title:L.correlationTitle(a),status:'in_progress',conclusion:null,...over};}
function fixtureFetch(a,{rows=[run(a)],live=run(a),commitTree=policy.tree,status=200,postValue={workflow_run_id:123},listCount=rows.length,listLink='',failAt=null,after=null,installationChanges={},tokenChanges={},botChanges={}}={}){let posts=0,requests=[];const f=async(url,opt)=>{requests.push([url,opt.method]);assert.equal(opt.redirect,'manual');if(url===jwks){assert.equal(opt.headers.Authorization,undefined);return json({keys:[key]});}if(failAt===url)throw Error('fixture transport loss');if(url.startsWith(appURL)){const parts=opt.headers.Authorization.slice(7).split('.');const msg=parts[0]+'.'+parts[1];assert.equal(verifySignature('RSA-SHA256',Buffer.from(msg),publicKey,Buffer.from(parts[2],'base64url')),true);assert.equal(JSON.parse(Buffer.from(parts[1],'base64url')).iss,String(app.app_id));if(url===appURL){return json({id:app.installation_id,app_id:app.app_id,account:{id:Number(owner)},repository_selection:'selected',suspended_at:null,app_slug:'fixture-pilot',permissions:perms,...installationChanges});}assert.equal(url,appURL+'/access_tokens');assert.deepEqual(JSON.parse(opt.body),{repository_ids:[rid],permissions:perms});return json({token:credential.token,expires_at:new Date(credential.expires_ms).toISOString(),repository_selection:'selected',repositories:[{id:rid,full_name:repo}],permissions:perms,...tokenChanges},{status:201});}if(url==='https://api.github.com/users/fixture-pilot%5Bbot%5D'){assert.equal(opt.headers.Authorization,undefined);return json({id:Number(policy.actor_id),type:'Bot',login:'fixture-pilot[bot]',...botChanges});}assert.ok(url.startsWith(api));if(after)await after(url,opt);if(opt.method==='POST'){posts++;assert.equal(url,api+'/actions/workflows/999/dispatches');assert.equal(opt.headers.Authorization,'Bearer '+credential.token);assert.deepEqual(JSON.parse(opt.body),{ref,inputs:{attempt_id:a.attempt_id,generation:String(a.generation),fence:a.fence}});return status===204?new Response(null,{status}):json(postValue,{status});}if(url===api)return json({id:rid,full_name:repo,private:false,default_branch:'main'});if(url===api+'/actions/workflows/999')return json({id:999,path:workflow,state:'active'});if(url.startsWith(api+'/branches/'))return json({commit:{sha:policy.head}});if(url.startsWith(api+'/git/commits/'))return json({sha:policy.head,tree:{sha:commitTree}});if(url.startsWith(api+'/contents/'))return json({type:'file',path:workflow,sha:P.PILOT_WORKFLOW_BLOB});if(url.startsWith(api+'/actions/workflows/999/runs?')){assert.equal(opt.headers.Authorization,undefined);return json({total_count:listCount,workflow_runs:rows},{headers:{Link:listLink}});}if(url===api+'/actions/runs/123'){assert.equal(opt.headers.Authorization,undefined);return json(live);}throw Error('unexpected URL');};return {f,get posts(){return posts},requests};}
const admitted=(d,b,tok,f,over={})=>P.admitPilotRunner(d,b,tok,policy,{clock,fetcher:f,storageReady:async()=>true,...over});
const dispatch=(d,a,f,creds=app,pol=policy)=>P.dispatchPilotOnce(d,a,pol,creds,{clock,fetcher:f});
const reload=(d,a)=>L.readCloudAttempt(d,a.owner,a.project,a.attempt_id);

import {createHash} from 'node:crypto';
import {mkdtempSync,rmSync,cpSync} from 'node:fs';
import {taskSubmit,taskStatus,runBatch} from '../tasks.mjs';
import {projectCreate,workflowCreate,workflowStart,workflowStatus} from '../orchestrator.mjs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {Miniflare,createFetchMock} from 'miniflare';
import {privateFetch} from '../private.mjs';
import {initializeFencedCheckpoint} from '../fenced-checkpoint.mjs';
import * as W from '../writer-witness.mjs';
import {initializePilotControl,pilotControlConfig,pilotTick} from '../pilot-control.mjs';
import {initializeControlSchema} from '../control-schema.mjs';
import {PREVIEW_HOST} from '../security.mjs';
const hash=s=>createHash('sha256').update(s).digest('hex');
const dir=mkdtempSync(join(tmpdir(),'agw14-'));
const opts=(root=dir)=>{const mock=createFetchMock();mock.disableNetConnect();return {modules:true,script:"export default {fetch(){return new Response('fixture')}}",compatibilityDate:'2026-08-06',d1Databases:['DB'],d1Persist:join(root,'d1'),kvNamespaces:['OAUTH_KV'],kvPersist:join(root,'kv'),fetchMock:mock}};
let mf=new Miniflare(opts()),pass=0,raw,db,kv,env,stage=null;
const counts={};
function metric(r){if(!stage)return;const m=r.meta;assert.ok(m&&Number.isFinite(m.rows_read)&&Number.isFinite(m.rows_written));const v=counts[stage]??={queries:0,reads:0,writes:0,sql_ms:0};v.queries++;v.reads+=m.rows_read;v.writes+=m.rows_written;v.sql_ms+=Number(m.duration??0);}
function wrap(d){return {prepare(sql){const make=s=>({bind(...args){return make(s.bind(...args))},first:async()=>{const r=await s.all();metric(r);return r.results[0]??null},all:async()=>{const r=await s.all();metric(r);return r},run:async()=>{const r=await s.run();metric(r);return r}});return make(d.prepare(sql))},withSession(x){return wrap(d.withSession(x))}};}
async function connect(){await mf.ready;raw=await mf.getD1Database('DB');db=wrap(raw);kv=await mf.getKVNamespace('OAUTH_KV');}
const ok=(label,x)=>{assert.ok(x,label);pass++;console.log('AGW14_PASS '+label)};
let requestID=0;
let liveHead=policy.head,gitReads=0;
const gitRead=async(url,opt)=>{
 gitReads++;assert.equal(opt.method,'GET');assert.equal(opt.headers.Authorization,undefined);assert.equal(opt.redirect,'manual');
 if(url===api)return json({id:rid,full_name:repo,private:false,default_branch:'main'});
 if(url===api+'/branches/'+encodeURIComponent(ref))return json({name:ref,commit:{sha:liveHead}});
 if(url===api+'/git/commits/'+liveHead)return json({sha:liveHead,tree:{sha:policy.tree}});
 throw Error('unapproved URL');
};
async function rpc(name,args={},options={}){
 const ctx={props:{userId:options.owner??owner},auth:{scope:options.scopes??['eg:read','eg:write']}};
 const r=await privateFetch(new Request(PREVIEW_HOST+'/mcp-private',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:++requestID,method:'tools/call',params:{name,arguments:args}})}),options.env??env,ctx,{gitFetcher:options.gitFetcher??gitRead});
 const data=await r.json();return data.result?.content?.[0]?.text?JSON.parse(data.result.content[0].text):data;
}
const denied=r=>r?.status==='DENIED'||r?.error==='fencing_required'||r?.error==='write_scope_required'||r?.error==='forbidden';
try{
 await connect();await raw.exec('CREATE TABLE eg_preview_identity(id INTEGER PRIMARY KEY,value TEXT NOT NULL);');
 await raw.exec("INSERT INTO eg_preview_identity VALUES(1,'execution-guard-preview-v1');");await kv.put('eg:preview:identity','execution-guard-preview-v1');
 // Old protected rows could already exist before deploying this candidate.
 const legacy='eg-fenced-legacy-fixture',normal='ordinary-legacy-fixture';
 const makeTask=async p=>taskSubmit(raw,owner,{project:p,idempotency_key:'fixture-legacy-'+p,kind:'sha256_verify',payload:{text:'42',expected_sha256:hash('42')}});
 const pt=await makeTask(legacy),nt=await makeTask(normal);
 await projectCreate(raw,owner,{project:legacy,record:{goal:'old protected row'}});
 const w=await workflowCreate(raw,owner,{project:legacy,name:'legacy fixture',idempotency_key:'fixture-workflow-legacy',steps:[{key:'health',operation:'health_probe'}]});
 await workflowStart(raw,owner,{project:legacy,workflow_id:w.workflow_id});

 ok('explicit fenced initialization',await initializeFencedCheckpoint(db));ok('idempotent initialization',await initializeFencedCheckpoint(db));
 await L.initializeCloudLedger(db);await initializePilotControl(db);assert.ok((await initializeControlSchema(db)).ok);
 const limits=Object.fromEntries(Object.entries(resource).map(([k,v])=>[k,v*10]));
 for(const s of ['system',owner+'/'+project]){await L.configureCloudBudget(db,s,1,now+240000,limits);await L.configureCloudDailyBudget(db,s,1,L.cloudDayStart(now),now+240000,limits);}
 const permit={owner,project,logical_id:randomUUID(),attempt_id:randomUUID(),generation:1,authorization_revision:1,repository_id:rid,workflow_id:999,ref,head:policy.head,tree:policy.tree,operation:'fixed-arithmetic-v1',operation_fingerprint:L.fixedOperationFingerprint,deadline_ms:now+180000,budget_revision:1,resources:resource};
 env={DB:db,OAUTH_KV:kv,EG_ENVIRONMENT:'preview',EG_PREVIEW_READY:'true',EG_AUTH_ENABLED:'true',EG_OWNER_GITHUB_ID:owner,GITHUB_CLIENT_ID:'fixture-client',GITHUB_CLIENT_SECRET:'fixture-only',EG_AGW14_CONTROL_ENABLED:'true',EG_ADMIN_GATEWAY_ENABLED:'true',EG_AGW9_ADMISSION_ENABLED:'true',EG_RELEASE_SHA:policy.head,EG_AGW9_POLICY_JSON:JSON.stringify(policy),EG_AGW14_PERMIT_JSON:JSON.stringify(permit),EG_AGW14_APP_ID:String(app.app_id),EG_AGW14_INSTALLATION_ID:String(app.installation_id),EG_AGW14_APP_PRIVATE_KEY:app.private_key_pem};
 const projectKey='eg-fenced-qual14',holder={project:projectKey,executor:'client-a',task:'fixed-task',expected_head:policy.head,expected_revision:0},otherHolder={...holder,executor:'client-b'};
 stage='api_legacy_denials';
 ok('legacy PUT denied before provisioning',denied(await rpc('checkpoint_put',{project:projectKey,expected_revision:0,value:'bad'})));
 ok('legacy alias submit denied',denied(await rpc('executor_submit',{project:projectKey,idempotency_key:'fixture-12345',kind:'health_probe',payload:{}})));
 ok('legacy project update denied',denied(await rpc('project_update',{project:projectKey,expected_revision:1,patch:{}})));
 ok('legacy workflow create denied',denied(await rpc('workflow_create',{project:projectKey,name:'fixture',idempotency_key:'fixture-12345',steps:[{key:'health',operation:'health_probe'}]})));
 ok('flag-off cannot reopen legacy PUT',denied(await rpc('checkpoint_put',{project:projectKey,expected_revision:0,value:'bad'},{env:{...env,EG_AGW14_CONTROL_ENABLED:'false'}})));
 ok('read-only caller cannot acquire',denied(await rpc('fenced_acquire',holder,{scopes:['eg:read']})));
 ok('wrong owner cannot acquire',denied(await rpc('fenced_acquire',holder,{owner:'wrong-owner'})));
 stage='api_concurrent_acquire';
 liveHead='d'.repeat(40);ok('different live branch HEAD denies even with matching release SHA',denied(await rpc('fenced_acquire',holder)));liveHead=policy.head;
 ok('live provider unavailable fails closed',denied(await rpc('fenced_acquire',holder,{gitFetcher:async()=>{throw Error('offline')}})));
 const race=await Promise.all([rpc('fenced_acquire',holder),rpc('fenced_acquire',otherHolder)]);ok('one API acquisition winner',race.filter(x=>x.status==='ACQUIRED').length===1);
 const win=race.find(x=>x.status==='ACQUIRED'),base=win.lease.executor==='client-a'?holder:otherHolder;
 const first={...base,lease_id:win.lease_id,generation:win.lease.generation,fencing_token:win.lease.fencing_token};
 const readback=await rpc('fenced_status',{project:projectKey});ok('lease capability not in status',!JSON.stringify(readback).includes(win.lease_id)&&readback.lease.generation===first.generation);
 stage='api_revoke_takeover';
 ok('forged capability denied',denied(await rpc('fenced_commit',{...first,lease_id:randomUUID(),operation_id:'forged',value:'bad'})));
 const renewed=await rpc('fenced_heartbeat',first);ok('MCP heartbeat retains exact generation',renewed.status==='RENEWED'&&renewed.lease.generation===first.generation);
 ok('protective release works with GitHub unavailable',(await rpc('fenced_release',first,{gitFetcher:async()=>assert.fail('release must not read GitHub')})).status==='RELEASED');
 const replacement=await rpc('fenced_acquire',otherHolder);ok('takeover increments generation',replacement.status==='ACQUIRED'&&replacement.lease.generation===first.generation+1);
 const current={...otherHolder,lease_id:replacement.lease_id,generation:replacement.lease.generation,fencing_token:replacement.lease.fencing_token};
 ok('stale holder with fresh generation denied',denied(await rpc('fenced_commit',{...first,generation:current.generation,fencing_token:current.generation,operation_id:'stale',value:'bad'})));
 stage='api_atomic_commit';
 liveHead='e'.repeat(40);ok('HEAD change after acquisition denies commit',denied(await rpc('fenced_commit',{...current,operation_id:'head-change',value:'bad'})));liveHead=policy.head;
 const payload={...current,operation_id:'delivery-1',value:'verified checkpoint fixture'};
 const writes=await Promise.all([rpc('fenced_commit',payload),rpc('fenced_commit',payload)]);
 ok('one atomic commit one deduplicated replay',writes.map(x=>x.status).sort().join(',')==='COMMITTED,DEDUPLICATED');
 const stored=await rpc('checkpoint_get',{project:projectKey});ok('legacy GET observes same committed value',stored.revision===1&&stored.value===payload.value);
 ok('legacy PUT fresh revision still denied',denied(await rpc('checkpoint_put',{project:projectKey,expected_revision:1,value:'bad'})));
 let direct=false;try{await raw.prepare('UPDATE eg_checkpoints SET value=?,revision=revision+1 WHERE owner=? AND project=?').bind('bad',owner,projectKey).run()}catch{direct=true;}ok('database trigger blocks alternate direct write',direct);
 let rename=false;try{await raw.prepare('UPDATE eg_checkpoints SET project=? WHERE owner=? AND project=?').bind('ordinary-rename',owner,projectKey).run()}catch{rename=true}ok('database trigger blocks rename out of protected namespace',rename);
 ok('conflicting duplicate denied',denied(await rpc('fenced_commit',{...payload,value:'different'})));
 stage='api_expiry_recovery';
 const newer={...holder,expected_revision:1};const lease2=await rpc('fenced_acquire',newer);
 const second={...newer,lease_id:lease2.lease_id,generation:lease2.lease.generation,fencing_token:lease2.lease.fencing_token};
 await raw.prepare('UPDATE eg_writer_lease SET expires=0 WHERE owner=? AND project=?').bind(owner,projectKey).run(); // fixture clock expiry only
 ok('expired capability rejected',denied(await rpc('fenced_commit',{...second,operation_id:'expired',value:'bad'})));
 const lease3=await rpc('fenced_acquire',newer);ok('expired lease takeover',lease3.status==='ACQUIRED'&&lease3.lease.generation===second.generation+1);
 await mf.dispose();mf=new Miniflare(opts());await connect();env={...env,DB:db,OAUTH_KV:kv};
 ok('restart rejects stale capability',denied(await rpc('fenced_commit',{...second,operation_id:'late',value:'bad'})));
 ok('stale owner revocation denied',denied(await rpc('fenced_revoke',{project:projectKey,expected_head:policy.head,expected_revision:1,generation:second.generation})));
 ok('explicit owner revocation exact generation',(await rpc('fenced_revoke',{project:projectKey,expected_head:policy.head,expected_revision:1,generation:lease3.lease.generation})).status==='REVOKED');
 ok('revoked holder cannot commit',denied(await rpc('fenced_commit',{...newer,lease_id:lease3.lease_id,generation:lease3.lease.generation,fencing_token:lease3.lease.generation,operation_id:'revoked',value:'bad'})));
 ok('restart preserves committed checkpoint',(await rpc('checkpoint_get',{project:projectKey})).value===payload.value);
 ok('old response exact replay read-only',(await rpc('fenced_commit',payload)).status==='DEDUPLICATED');
 const clockKey={owner,project:'eg-fenced-db-clock',executor:'fixture-clock',task:'fixed',lease_id:'fixture-clock-cap',expected_head:policy.head,expected_revision:0};
 await W.provisionWriter(raw,clockKey,policy.head,0);const cl=await W.acquireWriter(raw,clockKey,1000,100);
 ok('database clock independently rejects stale request timestamp',(await W.commitWriterResult(raw,{...clockKey,generation:cl.generation,enforce_db_clock:true},1001,'late-clock',policy.head,'bad')).status==='DENIED');
 stage='fenced_project_record';
 const projectRecord='eg-fenced-project-record',ph={...holder,project:projectRecord};
 const pl=await rpc('fenced_acquire',ph),pk={...ph,lease_id:pl.lease_id,generation:pl.lease.generation,fencing_token:pl.lease.fencing_token};
 const pr={...pk,operation_id:'project-create-1',expected_project_revision:0,record:{goal:'protected fixture',commit:policy.head,repository:{owner:'19wolfalone92',repo:'Execution-Guard'},branch:ref}};
 const pc=await rpc('fenced_project_commit',pr);ok('project record checkpoint and project revision created atomically',pc.status==='COMMITTED'&&pc.revision===1&&pc.project_revision===1);
 const pg=await rpc('project_get',{project:projectRecord});ok('legacy read sees fenced project record',pg.revision===1&&pg.record.goal==='protected fixture');
 const phistory=await rpc('project_history',{project:projectRecord,limit:10});ok('project history projected atomically',phistory.history.length===1&&phistory.history[0].revision===1);
 ok('legacy project update denied after fenced creation',denied(await rpc('project_update',{project:projectRecord,expected_revision:1,patch:{goal:'bad'}})));
 let projectDirect=false;try{await raw.prepare('UPDATE eg_projects SET revision=2,value=? WHERE owner=? AND project=?').bind('{}',owner,projectRecord).run()}catch{projectDirect=true;}ok('direct project write denied',projectDirect);
 let historyDirect=false;try{await raw.prepare('DELETE FROM eg_project_history WHERE owner=? AND project=?').bind(owner,projectRecord).run()}catch{historyDirect=true;}ok('protected project history immutable',historyDirect);
 const pl2=await rpc('fenced_acquire',{...ph,expected_revision:1}),pk2={...ph,expected_revision:1,lease_id:pl2.lease_id,generation:pl2.lease.generation,fencing_token:pl2.lease.fencing_token};
 ok('raw checkpoint cannot forge project mutation',denied(await rpc('fenced_commit',{...pk2,operation_id:'forged-project',value:'EG_PROJECT_RECORD_V1:'+JSON.stringify({kind:'eg_project_record_v1',expected_project_revision:1,record_json:'{}'})})));
 ok('reserved prefix cannot be bypassed with duplicate JSON keys',denied(await rpc('fenced_commit',{...pk2,operation_id:'duplicate-json-kind',value:'EG_PROJECT_RECORD_V1:{"kind":"eg_project_record_v1","expected_project_revision":1,"record_json":"{}","kind":"ordinary"}'})));
 // No prefix means plain checkpoint data, never a project mutation. Verify
 // SQLite and JS disagreement cannot cause the projection, in a separate scope.
 const rawProject='eg-fenced-ambiguous-json',rh={...holder,project:rawProject},rl=await rpc('fenced_acquire',rh);
 const plain=await rpc('fenced_commit',{...rh,lease_id:rl.lease_id,generation:rl.lease.generation,fencing_token:rl.lease.fencing_token,operation_id:'plain-ambiguous',value:'{"kind":"eg_project_record_v1","expected_project_revision":0,"record_json":"{}","kind":"ordinary"}'});
 ok('unprefixed ambiguous JSON cannot project a project record',plain.status==='COMMITTED'&&(await rpc('project_get',{project:rawProject})).found===false);
 const wrongProject=await rpc('fenced_project_commit',{...pk2,operation_id:'wrong-project-revision',expected_project_revision:0,record:{goal:'bad'}});
 ok('wrong project revision rolls back checkpoint and witness',denied(wrongProject)&&(await rpc('checkpoint_get',{project:projectRecord})).revision===1&&(await rpc('project_get',{project:projectRecord})).revision===1);
 ok('foreign repository metadata denied',denied(await rpc('fenced_project_commit',{...pk2,operation_id:'foreign-project',expected_project_revision:1,record:{repository:{owner:'other',repo:'other'}}})));
 const update={...pk2,operation_id:'project-update-2',expected_project_revision:1,record:{goal:'updated protected fixture',commit:policy.head}};
 const updated=await rpc('fenced_project_commit',update);ok('project update with independent revision CAS',updated.status==='COMMITTED'&&updated.revision===2&&updated.project_revision===2);
 ok('exact project replay deduplicated',(await rpc('fenced_project_commit',update)).status==='DEDUPLICATED');
 ok('project and checkpoint revision aligned after update',(await rpc('project_get',{project:projectRecord})).record.goal==='updated protected fixture'&&(await rpc('checkpoint_get',{project:projectRecord})).revision===2);
 stage='pilot_submit';
 const unavailable=await rpc('pilot_submit');ok('no preauthorization denies admission',unavailable.outcome==='DENIED');
 await L.registerCloudAuthorization(db,permit,now);
 const submitted=await rpc('pilot_submit');ok('MCP submit commits budgeted queue',submitted.outcome==='COMMITTED');
 ok('MCP submit replay deduplicated',(await rpc('pilot_submit')).outcome==='DEDUPLICATED');
 ok('manual tick rejects read-only scope',denied(await rpc('pilot_tick',{}, {scopes:['eg:read']})));
 const c=await pilotControlConfig(env);let attempt=await L.readCloudAttempt(db,owner,project,permit.attempt_id);const fetch=fixtureFetch(attempt);
 stage='pilot_dispatch';
 const dispatched=await Promise.all([pilotTick(c,{clock,fetcher:fetch.f}),pilotTick(c,{clock,fetcher:fetch.f})]);ok('one scheduler dispatch POST',fetch.posts===1&&dispatched.some(x=>x.status==='DISPATCH_ACCEPTED'));
 stage='runner_admission';
 attempt=await L.readCloudAttempt(db,owner,project,permit.attempt_id);const b=body(attempt),token=jwt(b);
 ok('runner authenticated via fixture JWT and independent run read',await admitted(db,b,token,fetch.f));
 ok('runner replay rejected',!(await admitted(db,b,token,fetch.f)));
 stage='pilot_reconcile';
 const complete=run(attempt,{status:'completed',conclusion:'success'}),ff=fixtureFetch(attempt,{rows:[complete],live:complete});
 const later=()=>now+16000;
 const logHost='fixture.blob.core.windows.net',logURL='https://'+logHost+'/fixed-log?sig=fixture-only';
 c.approvedLogHost=logHost;env={...env,EG_AGW15_LOG_HOST:logHost};
 const job={id:456,run_id:123,head_sha:policy.head,head_branch:ref,workflow_name:'Cloud machine pilot',name:'pilot',status:'completed',conclusion:'success',labels:['ubuntu-latest'],steps:[{number:1,name:'Set up job',status:'completed',conclusion:'success'},{number:2,name:'Authenticated admission then fixed operation',status:'completed',conclusion:'success'},{number:3,name:'Complete job',status:'completed',conclusion:'success'}],started_at:new Date(now).toISOString(),completed_at:new Date(now+10000).toISOString()};
 let verifierCalls=0;
 const independent=async(url,opt)=>{if(url===api+'/actions/runs/123/attempts/1/jobs?per_page=10'){verifierCalls++;return json({total_count:1,jobs:[job]});}if(url===api+'/actions/jobs/456'){verifierCalls++;return json(job);}if(url===api+'/actions/jobs/456/logs'){verifierCalls++;return new Response(null,{status:302,headers:{Location:logURL}});}if(url===logURL){verifierCalls++;assert.equal(opt.headers.Authorization,undefined);return new Response('EG_AGW9_FIXED_OUTPUT_SHA256='+hash('42')+'\n');}return ff.f(url,opt);};
 const pending=await pilotTick(c,{clock:later,fetcher:independent});ok('terminal observation retains slot without physical proof',pending.status==='TERMINATION_PENDING'&&!pending.slot_released&&pending.terminal_scope==='platform_terminal_only');
 const observation=await rpc('pilot_status');ok('independent evidence persisted and read back through MCP',observation.platform_evidence?.job?.id===456&&observation.platform_evidence.output_sha256===hash('42')&&!observation.slot_released);
 const er=await raw.prepare('SELECT digest,evidence FROM eg_pilot_observation WHERE attempt_id=?').bind(permit.attempt_id).first();ok('exact persisted evidence digest',hash(er.evidence)===er.digest);
 let immutable=false;try{await raw.prepare('UPDATE eg_pilot_observation SET evidence=? WHERE attempt_id=?').bind('{}',permit.attempt_id).run()}catch{immutable=true;}ok('platform evidence cannot be overwritten',immutable);
 stage='pilot_fixture_verify';
 const receipt=await pilotTick(c,{clock:()=>now+32000,fetcher:ff.f,verifier:async a=>({run:{id:123,run_attempt:1,repository_id:rid,workflow_id:999,event:'workflow_dispatch',head_branch:ref,head_sha:policy.head,tree:policy.tree,display_title:L.correlationTitle(a),operation_fingerprint:a.permit.operation_fingerprint,status:'completed',conclusion:'success'},conclusion:'success',platform_terminal:true,physical_termination:true,verification_scope:'independent_containment',output_sha256:hash('42'),evidence_sha256:hash('synthetic containment fixture only')})});
 ok('fixture containment proof accepted',receipt.status==='TERMINATION_CONFIRMED');
 stage='pilot_checkpoint_deliver';
 const delivered=await pilotTick(c,{clock:()=>now+33000,fetcher:async()=>assert.fail('no network during finalization')});
 ok('verified ledger result projected through fenced checkpoint',delivered.status==='SUCCEEDED'&&delivered.delivery==='DELIVERED');
 ok('reserved result cannot be acquired through user API',denied(await rpc('fenced_acquire',{...holder,project:delivered.checkpoint})));
 const proof=await rpc('checkpoint_get',{project:delivered.checkpoint});ok('delivered checkpoint exact receipt hash',JSON.parse(proof.value).receipt_sha256===delivered.receipt_sha256);
 ok('delivery retry no re-execution',(await pilotTick(c,{clock:()=>now+34000,fetcher:async()=>assert.fail('no network on replay')})).delivery==='DELIVERED');
 const lifecycle=Object.entries(counts).filter(([k])=>k.startsWith('pilot_')||k==='runner_admission').reduce((x,[,v])=>({reads:x.reads+v.reads,writes:x.writes+v.writes,queries:x.queries+v.queries}),{reads:0,writes:0,queries:0});
 ok('measured integrated fixture within provisional reservation',lifecycle.reads<=resource.d1_reads&&lifecycle.writes<=resource.d1_writes);
 console.log('AGW14_METRICS='+JSON.stringify({counts,lifecycle,external_fixture_calls:fetch.requests.length+ff.requests.length+verifierCalls,protected_git_read_calls:gitReads,scope:'MCP handler with injected authenticated contexts; actual workerd D1; fixture GitHub and physical proof; not hosted'}));

 stage='corruption_guard';
 const finished=await L.readCloudAttempt(db,owner,project,permit.attempt_id);
 await raw.prepare('UPDATE eg_cloud_attempt SET receipt_json=? WHERE attempt_id=?').bind('{}',permit.attempt_id).run();
 ok('corrupted terminal receipt not delivered',(await rpc('pilot_status')).delivery==='RECONCILE_REQUIRED'&&(await pilotTick(c,{clock:()=>now+35000})).delivery==='RECONCILE_REQUIRED');
 await raw.prepare('UPDATE eg_cloud_attempt SET receipt_json=? WHERE attempt_id=?').bind(finished.receipt_json,permit.attempt_id).run();
 ok('restored receipt matches checkpoint',(await rpc('pilot_status')).delivery==='DELIVERED');
 stage='cancel_unclaimed';
 const p2={...permit,logical_id:randomUUID(),attempt_id:randomUUID()};
 env={...env,EG_AGW14_PERMIT_JSON:JSON.stringify(p2)};
 await L.registerCloudAuthorization(db,p2,now);
 ok('second exact permit queued',(await rpc('pilot_submit')).outcome==='COMMITTED');
 const cancelled=await rpc('pilot_cancel');ok('unclaimed cancellation releases no-send slot',cancelled.status==='CANCELLED'&&cancelled.slot_released);
 const c2=await pilotControlConfig(env);
 ok('unclaimed cancellation delivered without network',(await pilotTick(c2,{clock:()=>now+36000,fetcher:async()=>assert.fail('cancelled unclaimed must not dispatch')})).delivery==='DELIVERED');
 stage='uncertain_recovery';
 const p3={...permit,logical_id:randomUUID(),attempt_id:randomUUID()};
 env={...env,EG_AGW14_PERMIT_JSON:JSON.stringify(p3)};await L.registerCloudAuthorization(db,p3,now);ok('third exact permit queued',(await rpc('pilot_submit')).outcome==='COMMITTED');
 const c3=await pilotControlConfig(env),a3=await L.readCloudAttempt(db,owner,project,p3.attempt_id);
 const lost=fixtureFetch(a3,{failAt:api+'/actions/workflows/999/dispatches'});let d3=await pilotTick(c3,{clock:()=>now+1000,fetcher:lost.f});
 ok('lost POST response remains uncertain',d3.status==='RECOVERY_PENDING');
 ok('consumed cancel retains physical slot',(await rpc('pilot_cancel')).status==='CANCEL_REQUESTED');
 const empty=fixtureFetch(a3,{rows:[],listCount:0});
 for(let i=1;i<=5;i++)await pilotTick(c3,{clock:()=>now+1000+16000*i,fetcher:empty.f});
 const ticks=await raw.prepare('SELECT ticks,protective_ticks FROM eg_pilot_tick WHERE attempt_id=?').bind(p3.attempt_id).first();
 ok('separate reserved protective ticks used after ordinary allowance',ticks.ticks===4&&ticks.protective_ticks===2);
 const blocked=await pilotTick(c3,{clock:()=>now+100000,fetcher:async()=>assert.fail('exhausted allowance')});
 ok('exhausted total poll allowance remains fail closed',blocked.scheduler==='POLL_LIMIT_OR_NOT_DUE'&&!blocked.slot_released&&lost.requests.filter(x=>x[0].endsWith('/dispatches')&&x[1]==='POST').length===1);
 stage=null;
 await runBatch(raw,owner,4,async()=>assert.fail('no external calls'),true);
 const ps=await taskStatus(raw,owner,{project:legacy,task_id:pt.task_id}),ns=await taskStatus(raw,owner,{project:normal,task_id:nt.task_id}),ws=await workflowStatus(raw,owner,{project:legacy,workflow_id:w.workflow_id});
 ok('legacy scheduler cannot mutate pre-existing protected tasks or workflows',ps.state==='queued'&&ws.workflow.state==='QUEUED');
 ok('unprotected legacy bounded task still runs',ns.state==='succeeded');
 // Restored independent emulator from closed-file D1/KV snapshot; not hosted restore.
 await mf.dispose();mf=null;
 const backup=mkdtempSync(join(tmpdir(),'agw14-restore-'));
 try{
  cpSync(join(dir,'d1'),join(backup,'d1'),{recursive:true});cpSync(join(dir,'kv'),join(backup,'kv'),{recursive:true});
  mf=new Miniflare(opts(backup));await connect();env={...env,DB:db,OAUTH_KV:kv};
  const restored=await rpc('checkpoint_get',{project:projectKey});
  ok('isolated D1/KV snapshot restores exact fenced checkpoint',restored.revision===1&&restored.value===payload.value);
  const c4=await pilotControlConfig(env);ok('restored consumed pilot cannot redispatch',(await pilotTick(c4,{clock:()=>now+110000,fetcher:async()=>assert.fail('no redispatch after restore')})).scheduler==='POLL_LIMIT_OR_NOT_DUE');
  await mf.dispose();mf=null;
 }finally{rmSync(backup,{recursive:true,force:true});}
 console.log('AGW14_RECOVERY_METRICS='+JSON.stringify({counts,scope:'additional cancellation, corruption, and bounded recovery fixture; not hosted'}));
 console.log('AGW14_TOTAL='+pass);
}finally{await mf?.dispose();rmSync(dir,{recursive:true,force:true});}
