"""Bounded end-to-end fixture experiment, no external commands or credentials."""
import json, tempfile, time, sys
from pathlib import Path
from core import Platform, ROLES, compute, FIXTURE_HASH, canonical, evaluate
from adapters import Supervisor
POLICY={'fixture_only':True,'production':False,'network':False}
HEAD='a'*40

def run(root):
    root=Path(root); p=Platform(root/'state.sqlite',root/'candidates')
    p.create_project('owner','fixture-project',HEAD,4,POLICY,list(ROLES))
    baseline={'algorithm':'baseline','outputs':compute('baseline')}; base=evaluate({'algorithm':'baseline','fixture':'membership-v1'},baseline)
    samples={}
    for alg in ('baseline','set'):
        for _ in range(5): compute(alg)
        a=[]
        for _ in range(50):
            t=time.process_time_ns(); compute(alg); a.append((time.process_time_ns()-t)/1e6)
        samples[alg]=a
    results=[]; start=time.perf_counter(); sup=Supervisor(p)
    for _ in range(3):
        tid=sup.step('fixture-project')
        if tid is None: break
        lease=p.claim('engineer-a','fixture-project',tid); p.run_fixture('engineer-a',lease)
        p.test_candidate('tester','fixture-project',tid); report=p.review('reviewer','fixture-project',tid)
        verdict=p.decide('release','fixture-project',tid); results.append({'id':tid,'report':report,'decision':verdict})
    elapsed=time.perf_counter()-start
    assert [r['decision'] for r in results]==['REJECTED','ACCEPTED']
    assert sup.step('fixture-project') is None
    old=dict(p.project('fixture-project')); events=p.row('SELECT count(*) FROM event')[0]; p.close()
    p=Platform(root/'state.sqlite',root/'candidates'); assert dict(p.project('fixture-project'))==old
    assert len(p.search('reviewer','fixture-project',''))==2
    p.stop('owner'); p.close()
    return {'scope':'offline deterministic fixture; no real project or LLM','baseline':base,'results':results,'algorithm_cpu_ms_raw':samples,'coordinator_wall_seconds':elapsed,'events_before_stop':events,'units_spent':old['spent'],'revision':old['revision'],'manual_invocations_observed':1,'fixture_hash':FIXTURE_HASH,'resumed_memory':True}
if __name__=='__main__':
    with tempfile.TemporaryDirectory() as d: print(json.dumps(run(d),indent=2))
