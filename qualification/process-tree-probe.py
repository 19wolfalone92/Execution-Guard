"""Linux qualification of known fixed process groups, not a general containment service.
A session-escape counterexample is expected to survive group kill; it is joined explicitly.
Never accept caller-provided PIDs or programs. Run only as a dedicated probe process.
"""
import ctypes,json,os,select,signal,subprocess,sys,time
from pathlib import Path
CHILD='import os,sys,time; os.setsid() if sys.argv[1]=="escape" else None; print(os.getpid(),flush=True); time.sleep(20)'
PARENT='''import subprocess,sys,time
p=subprocess.Popen([sys.executable,'-I','-S','-c',sys.argv[1],sys.argv[2]])
if sys.argv[2]=='orphan':sys.exit(0)
time.sleep(20)
'''
def dead(fd,ms=2000):
    p=select.poll();p.register(fd,select.POLLIN);return bool(p.poll(ms))
def wait_owned(pid,deadline):
    while time.monotonic()<deadline:
        try:
            got,status=os.waitpid(pid,os.WNOHANG)
            if got:return os.waitstatus_to_exitcode(status)
        except ChildProcessError: return None
        time.sleep(.005)
    raise TimeoutError('descendant not reaped')
def scenario(mode):
    p=subprocess.Popen([sys.executable,'-I','-S','-c',PARENT,CHILD,mode],stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,text=True,start_new_session=True)
    parent_fd=os.pidfd_open(p.pid);child_fd=None;child=None
    try:
        if not select.select([p.stdout],[],[],3)[0]:raise TimeoutError('fixture readiness')
        child=int(p.stdout.readline());child_fd=os.pidfd_open(child)
        group=os.getpgid(child)
        assert (group!=p.pid)==(mode=='escape')
        if mode=='orphan':assert p.wait(timeout=3)==0 and not dead(child_fd,0)
        start=time.monotonic()
        # Only known dedicated fixture group, never use a stale or externally supplied PID.
        assert mode=='escape' or os.getpgid(child)==p.pid
        os.killpg(p.pid,signal.SIGKILL)
        assert dead(parent_fd);parent_exit=p.wait(timeout=3)
        if mode=='escape':
            survived=not dead(child_fd,100);assert survived
            signal.pidfd_send_signal(child_fd,signal.SIGKILL)
        else:survived=False
        assert dead(child_fd)
        child_exit=wait_owned(child,time.monotonic()+3);assert child_exit==-signal.SIGKILL
        return {'mode':mode,'parent_exit':parent_exit,'child_exit':child_exit,'child_reaped':True,'escaped_group_kill':survived,'duration_ms':round((time.monotonic()-start)*1000,3),'status':'PASS' if not survived else 'LIMITATION_CONFIRMED'}
    finally:
        if child_fd is not None:
            if not dead(child_fd,0):signal.pidfd_send_signal(child_fd,signal.SIGKILL)
            dead(child_fd);os.close(child_fd)
        if p.poll() is None:signal.pidfd_send_signal(parent_fd,signal.SIGKILL)
        p.wait(timeout=3);os.close(parent_fd);p.stdout.close()
        if child is not None:
            try:wait_owned(child,time.monotonic()+3)
            except ChildProcessError:pass

def main():
    assert len(sys.argv)==2
    result={'scope':'fixed trusted fixture process groups only; no release of persistent job state','full_tree_termination':'NOT_QUALIFIED','cases':[],'delegated_cgroup_qualified':False}
    if sys.platform=='linux' and hasattr(os,'pidfd_open') and hasattr(signal,'pidfd_send_signal'):
        libc=ctypes.CDLL(None,use_errno=True)
        # Become subreaper in this dedicated process so orphaned fixture child can be waited.
        if libc.prctl(36,1,0,0,0)!=0:raise OSError(ctypes.get_errno(),'PR_SET_CHILD_SUBREAPER')
        for mode in ('normal','orphan','escape'):result['cases'].append(scenario(mode))
        try:os.waitpid(-1,os.WNOHANG)
        except ChildProcessError:result['no_remaining_owned_children']=True
        else:raise AssertionError('unexpected remaining child')
    else:result['blocker']='Linux pidfd/subreaper not available'
    Path(sys.argv[1]).write_text(json.dumps(result,indent=2)+'\n');print('PROCESS TREE PROBE '+json.dumps(result))
if __name__=='__main__':main()
