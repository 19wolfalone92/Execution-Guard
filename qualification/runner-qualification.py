"""Fixed, no-network engineering fixtures for the existing CI runner, not a remote executor.
No arguments are passed to shell; no user supplied commands or arbitrary process paths.
"""
import hashlib,json,os,platform,shutil,subprocess,sys,tempfile,time
from pathlib import Path

def run(argv,cwd,timeout=30):
    start=time.monotonic()
    p=subprocess.run(argv,cwd=cwd,check=True,timeout=timeout,stdout=subprocess.PIPE,stderr=subprocess.STDOUT,text=True)
    return {"status":"PASS","duration_ms":round((time.monotonic()-start)*1000,3),"stdout_sha256":hashlib.sha256(p.stdout.encode()).hexdigest(),"output":p.stdout[:2000]}

def main():
    assert len(sys.argv)==2
    out=Path(sys.argv[1]);out.mkdir(parents=True,exist_ok=True)
    result={"scope":"temporary CI or local runner; no persistent Heavy Executor", "platform":platform.platform(),"python":sys.version.split()[0],"capabilities":{},"fixtures":{},"process_tree":{"cgroup_v2_present":Path('/sys/fs/cgroup/cgroup.controllers').exists(),"cgroup_root_writable":os.access('/sys/fs/cgroup',os.W_OK),"delegated_cgroup_qualified":False,"pidfd":hasattr(os,'pidfd_open'),"full_tree_termination":"NOT_QUALIFIED"}}
    for name in ['git','python3','node','java','javac','kotlinc','cmake','ninja','gradle','sdkmanager','adb']:
        result['capabilities'][name]={'status':'DISCOVERED_NOT_QUALIFIED' if shutil.which(name) else 'NOT_FOUND'}
    with tempfile.TemporaryDirectory(prefix='agw-runner-') as d:
        p=Path(d)
        for name,argv in [('git',['git','--version']),('python3',[sys.executable,'--version']),('node',['node','--version']),('java',['java','-version']),('javac',['javac','-version']),('cmake',['cmake','--version']),('ninja',['ninja','--version'])]:
            if shutil.which(argv[0]): result['capabilities'][name]=run(argv,p)
        if shutil.which('javac') and shutil.which('java'):
            (p/'Main.java').write_text('public class Main { public static void main(String[] args) { System.out.println(6*7); } }\n')
            build=run(['javac','Main.java'],p);execute=run(['java','-cp',str(p),'Main'],p);assert execute['output'].strip()=='42'
            result['fixtures']['java']={'status':'PASS','build':build,'execute':execute,'class_sha256':hashlib.sha256((p/'Main.class').read_bytes()).hexdigest()}
        else: result['fixtures']['java']={'status':'BLOCKED'}
        if shutil.which('cmake') and shutil.which('ninja'):
            (p/'CMakeLists.txt').write_text('cmake_minimum_required(VERSION 3.15)\nproject(agw_fixture C)\nadd_executable(agw_fixture main.c)\n')
            (p/'main.c').write_text('#include <stdio.h>\nint main(void){puts("42");return 0;}\n')
            configure=run(['cmake','-S','.','-B','build','-G','Ninja'],p);build=run(['cmake','--build','build'],p);execute=run([str(p/'build/agw_fixture')],p);assert execute['output'].strip()=='42'
            result['fixtures']['cmake_ninja']={'status':'PASS','configure':configure,'build':build,'execute':execute,'binary_sha256':hashlib.sha256((p/'build/agw_fixture').read_bytes()).hexdigest()}
        else: result['fixtures']['cmake_ninja']={'status':'BLOCKED'}
    result['fixtures']['gradle_android']={'status':'NOT_QUALIFIED','reason':'No approved dependency/runtime containment contract; discovery is not build qualification'}
    result['fixtures']['kotlin']={'status':'NOT_QUALIFIED','reason':'Discovery only; no pinned compiler fixture'}
    (out/'RUNNER-QUALIFICATION.json').write_text(json.dumps(result,indent=2)+'\n')
    print('RUNNER QUALIFICATION '+json.dumps(result))
if __name__=='__main__':main()
