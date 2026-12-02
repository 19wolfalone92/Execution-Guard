import importlib.util, tempfile, unittest, copy
from pathlib import Path
spec=importlib.util.spec_from_file_location('receipt',Path(__file__).resolve().parents[1]/'qualification/execution-receipt.py');r=importlib.util.module_from_spec(spec);spec.loader.exec_module(r)
class Receipt(unittest.TestCase):
    def test_receipt_identity_integrity(self):
        with tempfile.TemporaryDirectory() as d:
            p=Path(d)
            for name in r.FILES:(p/name).write_text('fixture')
            h='a'*40;t='b'*40
            (p/'HEAD-SHA.txt').write_text(h+'\n');(p/'TREE-SHA.txt').write_text(t+'\n')
            env={'GITHUB_SHA':h,'GITHUB_RUN_ID':'42','GITHUB_RUN_ATTEMPT':'1','GITHUB_JOB':'qualify','GITHUB_REPOSITORY':r.REPO,'GITHUB_REF':r.BRANCH,'GITHUB_EVENT_NAME':'push','GITHUB_WORKFLOW':'Administrative Gateway isolated qualification'}
            v=r.create(p,env);self.assertTrue(r.verify(p,v))
            run={'id':42,'run_attempt':1,'head_sha':h,'head_commit':{'tree_id':t},'head_branch':r.BRANCH.removeprefix('refs/heads/'),'event':'push','name':v['workflow'],'path':'.github/workflows/administrative-gateway-qualification.yml','repository':{'full_name':r.REPO},'status':'completed','conclusion':'success'}
            job={'id':50,'run_id':42,'name':'qualify','status':'completed','conclusion':'success'}
            artifact={'id':60,'workflow_run':{'id':42,'head_sha':h},'name':'agw-exact-source-evidence','expired':False,'digest':'sha256:'+'d'*64}
            self.assertTrue(r.reconcile(v,run,job,artifact,h,t,'d'*64)['verified'])
            for field,bad in [('head_sha','c'*40),('run_attempt',2),('conclusion','failure')]:
                with self.assertRaises(ValueError):r.reconcile(v,{**run,field:bad},job,artifact,h,t,'d'*64)
            with self.assertRaises(ValueError):r.reconcile(v,run,job,artifact,h,t,'e'*64)
            for key,wrong in [('project_id','other'),('tested_head','c'*40),('run_id',True),('execution_attempt_id','wrong'),('status','SUCCESS'),('baseline_head','c'*40),('repository','other/repo')]:
                b=copy.deepcopy(v);b[key]=wrong
                with self.assertRaises(ValueError):r.verify(p,b)
            (p/'SOURCE.zip').write_text('tampered')
            with self.assertRaises(ValueError):r.verify(p,v)
