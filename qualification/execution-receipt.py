"""Create and verify the evidence receipt of an existing authorized CI workflow.
A receipt is not a trusted external status or physical termination proof.
Caller must compare run, job, artifact and digest against independent GitHub API.
"""
import hashlib,json,os,re,sys
from pathlib import Path
HEX=re.compile(r'^[a-f0-9]{64}$');GIT=re.compile(r'^[a-f0-9]{40}$')
BASE='702aa5095fe2e54daed11e942a5af24b4a02ccd8'
REPO='19wolfalone92/Execution-Guard';BRANCH='refs/heads/feature/administrative-gateway-agw1-20261202'
FILES=('SOURCE.zip','GIT-TREE.txt','TREE-SHA.txt','HEAD-SHA.txt','CANDIDATE.patch','RUNNER-QUALIFICATION.json','PROCESS-TREE-QUALIFICATION.json','MCP-OUTPUT-SCHEMAS.json','MCP-RESPONSES.json')
def sha(p):
    with p.open('rb') as f:return hashlib.file_digest(f,'sha256').hexdigest()
def validate(r):
    if set(r)!={'schema','project_id','logical_job_id','execution_attempt_id','repository','ref','event','workflow','run_id','run_attempt','job_key','expected_head','tested_head','git_tree','baseline_head','status','files'}:raise ValueError('receipt fields')
    if r['schema']!='agw-ci-receipt-v1' or r['project_id']!='execution-guard-admin-gateway' or r['repository']!=REPO or r['ref']!=BRANCH or r['event']!='push' or r['workflow']!='Administrative Gateway isolated qualification' or r['job_key']!='qualify' or r['baseline_head']!=BASE or r['status']!='QUALIFICATION_STEPS_COMPLETED':raise ValueError('scope mismatch')
    if not all(type(r[k]) is int and 0<r[k]<=2**53-1 for k in ('run_id','run_attempt')):raise ValueError('run identity')
    if not all(isinstance(r[k],str) and GIT.fullmatch(r[k]) for k in ('expected_head','tested_head','git_tree')) or r['expected_head']!=r['tested_head']:raise ValueError('head mismatch')
    if r['logical_job_id']!='agw3-'+r['expected_head'] or r['execution_attempt_id']!=f"{r['run_id']}:{r['run_attempt']}:{r['job_key']}":raise ValueError('job identity')
    if set(r['files'])!=set(FILES) or not all(isinstance(x,str) and HEX.fullmatch(x) for x in r['files'].values()):raise ValueError('artifact manifest')
    return r

def verify(folder,r):
    validate(r)
    if any(not (folder/n).is_file() or sha(folder/n)!=h for n,h in r['files'].items()):raise ValueError('artifact digest mismatch')
    if (folder/'HEAD-SHA.txt').read_text().strip()!=r['tested_head'] or (folder/'TREE-SHA.txt').read_text().strip()!=r['git_tree']:raise ValueError('artifact identity mismatch')
    return True

def reconcile(r,run,job,artifact,approved_head,approved_tree,archive_sha256):
    """Verify connector-sourced metadata separately from the untrusted runner receipt."""
    validate(r)
    if approved_head!=r['expected_head'] or approved_tree!=r['git_tree']:raise ValueError('approval mismatch')
    if run.get('id')!=r['run_id'] or run.get('run_attempt')!=r['run_attempt'] or run.get('head_sha')!=approved_head or run.get('head_commit',{}).get('tree_id')!=approved_tree or run.get('head_branch')!=BRANCH.removeprefix('refs/heads/') or run.get('event')!='push' or run.get('name')!=r['workflow'] or run.get('path')!='.github/workflows/administrative-gateway-qualification.yml' or run.get('repository',{}).get('full_name')!=REPO or run.get('status')!='completed' or run.get('conclusion')!='success':raise ValueError('run mismatch or not successful')
    if job.get('run_id')!=r['run_id'] or job.get('name')!=r['job_key'] or job.get('status')!='completed' or job.get('conclusion')!='success' or type(job.get('id')) is not int:raise ValueError('job mismatch')
    if artifact.get('workflow_run',{}).get('id')!=r['run_id'] or artifact.get('workflow_run',{}).get('head_sha')!=approved_head or artifact.get('name')!='agw-exact-source-evidence' or artifact.get('expired') is not False or artifact.get('digest')!='sha256:'+archive_sha256 or not HEX.fullmatch(archive_sha256) or type(artifact.get('id')) is not int:raise ValueError('artifact mismatch')
    return {'verified':True,'run_id':run['id'],'job_id':job['id'],'artifact_id':artifact['id'],'archive_sha256':archive_sha256,'head':approved_head,'tree':approved_tree}

def create(folder,env):
    head=env['GITHUB_SHA'];run_id=int(env['GITHUB_RUN_ID']);attempt=int(env['GITHUB_RUN_ATTEMPT']);job=env['GITHUB_JOB']
    r={'schema':'agw-ci-receipt-v1','project_id':'execution-guard-admin-gateway','logical_job_id':'agw3-'+head,'execution_attempt_id':f'{run_id}:{attempt}:{job}','repository':env['GITHUB_REPOSITORY'],'ref':env['GITHUB_REF'],'event':env['GITHUB_EVENT_NAME'],'workflow':env['GITHUB_WORKFLOW'],'run_id':run_id,'run_attempt':attempt,'job_key':job,'expected_head':head,'tested_head':(folder/'HEAD-SHA.txt').read_text().strip(),'git_tree':(folder/'TREE-SHA.txt').read_text().strip(),'baseline_head':BASE,'status':'QUALIFICATION_STEPS_COMPLETED','files':{n:sha(folder/n) for n in FILES}}
    verify(folder,r);return r
if __name__=='__main__':
    assert len(sys.argv)==2
    folder=Path(sys.argv[1]);r=create(folder,os.environ);(folder/'EXECUTION-RECEIPT.json').write_text(json.dumps(r,indent=2)+'\n');print('EXECUTION RECEIPT '+json.dumps(r))
