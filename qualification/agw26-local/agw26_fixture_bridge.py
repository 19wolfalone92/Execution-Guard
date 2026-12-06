"""Integrates one real model choice with the unchanged AGW25 finite fixture.
External child processes are trusted, same host UID. No external auth or arbitrary-agent sandbox.
"""
import bisect, dataclasses, hashlib, json, os, resource, subprocess, sys, tempfile, time
from pathlib import Path
def emit(x):print(json.dumps(x,separators=(',',':'),sort_keys=True))
def strict_input():
    b=sys.stdin.buffer.read(65537);assert len(b)<=65536
    return json.loads(b)
def work():
    d=strict_input(); assert set(d)=={'algorithm','values','queries'}
    a=d['algorithm'];v=d['values'];q=d['queries'];assert len(v)==2048 and len(q)==256 and a in ('baseline','set','broken')
    t=time.process_time_ns()
    for _ in range(50):
        if a=='baseline': res=[x in v for x in q]
        elif a=='set':
            lookup=set(v);res=[x in lookup for x in q]
        else:res=[True for _ in q]
    emit({'pid':os.getpid(),'candidate':{'algorithm':a,'outputs':res},'cpu_ns_50':time.process_time_ns()-t})
def review():
    d=strict_input();assert set(d)=={'values','queries','candidate','digest'}
    v=sorted(d['values']);q=d['queries'];candidate=d['candidate'];assert len(v)==2048 and len(q)==256
    raw=json.dumps(candidate,sort_keys=True,separators=(',',':'),ensure_ascii=True,allow_nan=False).encode()
    got=hashlib.sha256(raw).hexdigest();expected=[]
    for x in q:
        i=bisect.bisect_left(v,x);expected.append(i<len(v) and v[i]==x)
    emit({'pid':os.getpid(),'matches':candidate['outputs']==expected,'digest_matches':got==d['digest'],'digest':got,'n':len(expected)})
def limits():
    for k,v in [(resource.RLIMIT_CPU,2),(resource.RLIMIT_AS,128*1024**2),(resource.RLIMIT_FSIZE,65536),(resource.RLIMIT_NOFILE,32),(resource.RLIMIT_CORE,0)]:
        resource.setrlimit(k,(v,v))
def call(mode,obj,dir):
    t=time.perf_counter();p=subprocess.run([sys.executable,'-I','-S',str(Path(__file__).resolve()),mode],input=json.dumps(obj),text=True,capture_output=True,timeout=8,cwd=dir,env={'PATH':'/usr/bin:/bin','LANG':'C.UTF-8'},preexec_fn=limits)
    assert p.returncode==0,(mode,p.returncode,p.stderr)
    z=json.loads(p.stdout);z['wall_s']=time.perf_counter()-t;return z
def main():
    root,free,constrained,out=map(Path,sys.argv[1:]);sys.path.insert(0,str(root/'autonomy_lab'))
    from core import Platform,ROLES,Denied,canonical,digest,VALUES,QUERIES
    from adapters import ProposalAdapter
    raw=next(x['response'] for x in json.loads(free.read_text())['prompts'] if x['name']=='engineering')
    ml=json.loads(constrained.read_text());assert ml['winner']==max(ml['candidate_logits'],key=ml['candidate_logits'].get)
    p='fixture-project';h='a'*40
    with tempfile.TemporaryDirectory() as td:
        d=Path(td);a=d/'engineer';b=d/'reviewer';a.mkdir();b.mkdir()
        plat=Platform(d/'state.sqlite',d/'artifacts');plat.create_project('owner',p,h,4,{'fixture_only':True,'production':False,'network':False},list(ROLES))
        try:ProposalAdapter().decode(raw,(p,h,0))
        except Denied as e:first={'status':'REJECTED_BEFORE_SUBMIT','reason':str(e)}
        else:raise AssertionError('malformed first proposal must be rejected')
        spec=ProposalAdapter().decode(canonical({'project':p,'head':h,'revision':0,'proposal':json.loads(ml['winner'])}),(p,h,0))
        tid=plat.submit('manager',p,'model-constrained',spec,h,0)
        lease=plat.claim('engineer-a',p,tid)
        def denied(name,fn):
            try:fn()
            except Denied as e:return {'test':name,'denied':True,'reason':str(e)}
            raise AssertionError(name)
        neg=[denied('wrong_actor_lease',lambda:plat.heartbeat('engineer-b',lease))]
        inp={'values':VALUES,'queries':QUERIES}
        baseline=call('--worker',dict(inp,algorithm='baseline'),a)
        actual=call('--worker',dict(inp,algorithm=spec['algorithm']),a)
        assert actual['pid']!=os.getpid()
        result=actual['candidate'];rh=plat.finish('engineer-a',lease,result)
        independent=call('--reviewer',dict(inp,candidate=result,digest=rh),b)
        assert independent['pid']!=actual['pid'] and independent['pid']!=os.getpid()
        assert independent['matches'] and independent['digest_matches']
        # Actual distinct reviewer computation rejects a tampered candidate.
        tampered={'algorithm':result['algorithm'],'outputs':list(result['outputs'])};tampered['outputs'][0]=not tampered['outputs'][0]
        bad=call('--reviewer',dict(inp,candidate=tampered,digest=rh),b)
        assert not bad['matches'] and not bad['digest_matches']
        neg.append(denied('engineer_self_review',lambda:plat.review('engineer-a',p,tid)))
        test=plat.test_candidate('tester',p,tid);report=plat.review('reviewer',p,tid)
        assert test==report
        decision=plat.decide('release',p,tid)
        state=dict(plat.project(p));events=[dict(x) for x in plat.db.execute('SELECT * FROM event ORDER BY seq')];plat.close()
        plat=Platform(d/'state.sqlite',d/'artifacts');assert dict(plat.project(p))==state
        assert plat.task(p,tid)['state']==decision
        # A separate, explicitly synthetic cancellation probe is not a second model candidate.
        sid=plat.submit('manager',p,'stop-control',{'algorithm':'baseline','fixture':'membership-v1'},h,state['revision'])
        sl=plat.claim('engineer-b',p,sid);plat.stop('owner')
        neg.append(denied('late_finish_after_stop',lambda:plat.finish('engineer-b',sl,baseline['candidate'])))
        plat.close();plat=Platform(d/'state.sqlite',d/'artifacts')
        assert plat.task(p,sid)['state']=='CANCELLED'
        neg.append(denied('claim_after_restart_stop',lambda:plat.claim('engineer-a',p,sid)))
        control=dict(plat.row('SELECT * FROM control WHERE id=1'));plat.close()
    out.write_text(json.dumps({'scope':'one real LLM-selected bounded engineering fixture; separate trusted child processes; same UID, no external auth, no independent reviewer lease, no network sandbox in this run; AGW25 core unchanged','first':first,'model_choice':spec,'task_id':tid,'lease':dataclasses.asdict(lease),'engineer_pid':actual['pid'],'reviewer_pid':independent['pid'],'baseline_cpu_ns_50':baseline['cpu_ns_50'],'candidate_cpu_ns_50':actual['cpu_ns_50'],'baseline_wall_s':baseline['wall_s'],'candidate_wall_s':actual['wall_s'],'independent':independent,'tamper_negative':bad,'report':report,'decision':decision,'logical_resource_units_spent':state['spent'],'project_revision_after':state['revision'],'host_event_log':events,'negative_authorization_fixture':neg,'stop_persisted':bool(control['stopped']),'reopen_state_match':True,'note':'No real project writes; one admitted engineering task, first proposal failed at parser; not two independently authenticated model candidates.'},indent=2))
if __name__=='__main__':
    if len(sys.argv)==2 and sys.argv[1]=='--worker':work()
    elif len(sys.argv)==2 and sys.argv[1]=='--reviewer':review()
    else:main()
