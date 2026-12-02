import concurrent.futures
import hashlib
import json
import os
import sqlite3
import subprocess
import sys
import tempfile
import time
import unittest
from pathlib import Path
from contextlib import closing
from unittest.mock import patch
from admin_gateway import Gateway, file_digest

P='execution-guard-pro'
class Qualification(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory(); self.root=Path(self.tmp.name); self.g=Gateway(self.root/'state')
    def tearDown(self): self.tmp.cleanup()
    def prep(self,key='test-key-0001',kind='sha256',payload=None,ttl=300):
        return self.g.prepare(P,key,kind,{'text':'abc'} if payload is None else payload,ttl)
    def queued(self,**kw):
        r=self.prep(**kw); return self.g.approve(P,r['id'],r['fingerprint'])
    def test_100_sequential_and_readback(self):
        start=time.monotonic()
        for i in range(100):
            value=f'qualification:{i}'
            r=self.queued(key=f'sequence-{i:04}',payload={'text':value}); out=self.g.run(P,r['id'])
            self.assertEqual(out['state'],'SUCCEEDED')
            self.assertEqual(Gateway(self.root/'state').artifacts(P,r['id'])['result']['sha256'],hashlib.sha256(value.encode()).hexdigest())
        with closing(sqlite3.connect(self.g.path)) as c, c:
            self.assertEqual(c.execute("SELECT COUNT(*) FROM jobs WHERE state='SUCCEEDED'").fetchone()[0],100)
            self.assertEqual(c.execute("SELECT COUNT(*) FROM audit WHERE action='CLAIMED'").fetchone()[0],100)
        print(f'100 real sequential SHA-256 jobs: {time.monotonic()-start:.3f}s',flush=True)
    def test_concurrent_dedup(self):
        r=self.queued(kind='delay_probe',payload={'milliseconds':300})
        def attempt(_):
            try:return Gateway(self.root/'state').run(P,r['id'])['state']
            except ValueError:return 'DENIED'
        with concurrent.futures.ThreadPoolExecutor(max_workers=12) as e: results=list(e.map(attempt,range(12)))
        self.assertEqual(results.count('SUCCEEDED'),1); self.assertEqual(results.count('DENIED'),11)
        self.assertEqual([x['action'] for x in self.g.audit(P,r['id'])].count('CLAIMED'),1)
    def test_concurrent_prepare(self):
        def attempt(_): return Gateway(self.root/'state').prepare(P,'same-key-000','sha256',{'text':'abc'})['id']
        with concurrent.futures.ThreadPoolExecutor(max_workers=12) as e: ids=list(e.map(attempt,range(12)))
        self.assertEqual(len(set(ids)),1)
    def test_scope_and_arbitrary_command(self):
        with self.assertRaises(ValueError):self.g.prepare('foreign','test-key-0000','sha256',{'text':'abc'})
        with self.assertRaises(ValueError):self.prep(kind='shell',payload={'command':'echo x'})
        with self.assertRaises(ValueError):self.prep(kind='toolchain',payload={'executable':'sh'})
        r=self.prep()
        with self.assertRaises(ValueError):self.g.status('williams-bot',r['id'])
    def test_wrong_approval_and_replay(self):
        r=self.prep()
        with self.assertRaises(ValueError):self.g.run(P,r['id'])
        with self.assertRaises(ValueError):self.g.approve(P,r['id'],'bad')
        self.g.approve(P,r['id'],r['fingerprint'])
        with self.assertRaises(ValueError):self.g.approve(P,r['id'],r['fingerprint'])
        self.g.run(P,r['id'])
        with self.assertRaises(ValueError):self.g.run(P,r['id'])
    def test_expired_approval(self):
        r=self.prep(ttl=1)
        with patch('admin_gateway.time.time',return_value=time.time()+2):
            with self.assertRaises(ValueError):self.g.approve(P,r['id'],r['fingerprint'])
    def test_conflicting_idempotency(self):
        r=self.prep(); self.assertEqual(self.prep()['id'],r['id'])
        with self.assertRaises(ValueError):self.prep(payload={'text':'different'})
    def test_cancel(self):
        r=self.queued(); self.assertEqual(self.g.cancel(P,r['id'])['state'],'CANCELLED')
        with self.assertRaises(ValueError):self.g.run(P,r['id'])
    def test_crash_recovery_and_fencing(self):
        r=self.queued(kind='delay_probe',payload={'milliseconds':500})
        proc=subprocess.Popen([sys.executable,str(Path(__file__).with_name('admin_gateway.py')),'--state',str(self.root/'state'),'run','--job',r['id']],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
        try:
            deadline=time.monotonic()+3
            while self.g.status(P,r['id'])['state']!='RUNNING' and time.monotonic()<deadline: time.sleep(.01)
            claimed=self.g.status(P,r['id']); self.assertEqual(claimed['state'],'RUNNING')
        finally: proc.kill(); proc.wait(timeout=5)
        # Actual process killed; advance test clock for 75-second lease rather than waiting.
        with patch('admin_gateway.time.time',return_value=claimed['deadline']+1):
            self.assertEqual(Gateway(self.root/'state').recover(),1)
        self.assertEqual(self.g.status(P,r['id'])['state'],'RECOVERY_PENDING')
        with self.assertRaises(ValueError):self.g.finish(P,r['id'],claimed['lease'],{},True)
        with self.assertRaises(ValueError):self.g.run(P,r['id'])
    @unittest.skipUnless(sys.platform=='linux' and hasattr(os,'pidfd_open'),'Linux pidfd required')
    def test_physical_cancel_owned_leaf(self):
        import select
        r=self.queued(kind='delay_probe',payload={'milliseconds':5000})
        captured=[]; real=subprocess.Popen
        def spawn(*args,**kwargs):
            child=real(*args,**kwargs); captured.append((child,os.pidfd_open(child.pid))); return child
        with patch('admin_gateway.subprocess.Popen',side_effect=spawn):
            with concurrent.futures.ThreadPoolExecutor(max_workers=1) as pool:
                f=pool.submit(self.g.run,P,r['id']); deadline=time.monotonic()+3
                while not captured and time.monotonic()<deadline: time.sleep(.01)
                self.assertEqual(len(captured),1)
                child,fd=captured[0]
                try:
                    t=time.monotonic(); self.assertEqual(self.g.cancel(P,r['id'])['state'],'CANCEL_REQUESTED')
                    self.assertIn(self.g.cancel(P,r['id'])['state'],('CANCEL_REQUESTED','CANCELLED'))
                    self.assertEqual(f.result(timeout=3)['state'],'CANCELLED')
                    poll=select.poll();poll.register(fd,select.POLLIN);self.assertTrue(poll.poll(0))
                    self.assertIsNotNone(child.returncode); self.assertEqual(child.returncode,-9)
                    self.assertLess(time.monotonic()-t,3)
                    proof=self.g.artifacts(P,r['id'])['result']['termination'];self.assertTrue(proof['pidfd_join']);self.assertTrue(proof['cancel_signal_sent'])
                    actions=[x['action'] for x in self.g.audit(P,r['id'])];self.assertEqual(actions.count('TERMINATION_CONFIRMED'),1)
                    with self.assertRaises(ValueError):self.g.run(P,r['id'])
                    print('pidfd physical cancel ms:',round((time.monotonic()-t)*1000,3),flush=True)
                finally:os.close(fd)
    def test_cancel_requested_lease_expiry_never_terminal(self):
        r=self.queued(kind='delay_probe',payload={'milliseconds':1}); claimed=self.g.claim(P,r['id'])
        self.assertEqual(self.g.cancel(P,r['id'])['state'],'CANCEL_REQUESTED')
        with patch('admin_gateway.time.time',return_value=claimed['deadline']+1):
            self.assertEqual(self.g.recover(),1)
        self.assertEqual(self.g.status(P,r['id'])['state'],'RECOVERY_PENDING')
        with self.assertRaises(ValueError):self.g.run(P,r['id'])
        with self.assertRaises(ValueError):self.g.finish(P,r['id'],claimed['lease'],{},True)
    def test_leaf_success_without_join_denied(self):
        r=self.queued(); claimed=self.g.claim(P,r['id'])
        with self.assertRaises(ValueError):self.g.finish(P,r['id'],claimed['lease'],{'sha256':'fake'},True)
        self.assertEqual(self.g.status(P,r['id'])['state'],'RUNNING')
    def test_toolchain_cancel_denied_without_containment(self):
        r=self.queued(kind='toolchain',payload={});self.g.claim(P,r['id'])
        with self.assertRaises(ValueError):self.g.cancel(P,r['id'])
    def test_private_directory(self):
        public=self.root/'public'; public.mkdir(mode=0o755)
        with self.assertRaises(ValueError):Gateway(public)
        symlink=self.root/'link'; symlink.symlink_to(self.root/'state',target_is_directory=True)
        with self.assertRaises(ValueError):Gateway(symlink)
    def test_backup_restore_and_pending_denial(self):
        r=self.queued(); self.g.run(P,r['id']); pending=self.queued(key='pending-key-1')
        b=self.g.backup(self.root/'backup'); self.assertEqual(file_digest(b['path']),b['sha256'])
        restored=Gateway.restore_isolated(b['path'],b['sha256'],self.root/'restored')
        self.assertEqual(restored.artifacts(P,r['id']),self.g.artifacts(P,r['id']))
        self.assertEqual(restored.status(P,pending['id'])['state'],'UNKNOWN')
        self.assertEqual(self.g.status(P,pending['id'])['state'],'QUEUED')
        with self.assertRaises(ValueError):Gateway.restore_isolated(b['path'],b['sha256'],self.root/'state')
        with self.assertRaises(ValueError):Gateway.restore_isolated(b['path'],'0'*64,self.root/'wrong')
        print('isolated SQLite backup and restore, snapshot SHA256:',b['sha256'],flush=True)
    def test_corrupted_result_and_payload(self):
        r=self.queued(); self.g.run(P,r['id'])
        with closing(sqlite3.connect(self.g.path)) as c, c:c.execute("UPDATE jobs SET result='{}' WHERE id=?",(r['id'],))
        with self.assertRaises(ValueError):self.g.artifacts(P,r['id'])
        q=self.queued(key='tamper-key-1')
        with closing(sqlite3.connect(self.g.path)) as c, c:c.execute("UPDATE jobs SET payload=? WHERE id=?",(json.dumps({'text':'changed'}),q['id']))
        self.assertEqual(self.g.run(P,q['id'])['state'],'FAILED')
    def test_optional_toolchain_discovery_does_not_spawn(self):
        from types import SimpleNamespace
        from admin_gateway import TOOLCHAIN_DISCOVERY_ONLY
        r=self.queued(kind='toolchain',payload={})
        with patch('admin_gateway.shutil.which',side_effect=lambda name,**kw:'/usr/bin/'+name), patch('admin_gateway.subprocess.run',return_value=SimpleNamespace(returncode=0,stdout=b'version')) as run:
            self.assertEqual(self.g.run(P,r['id'])['state'],'SUCCEEDED')
            args=[Path(x.args[0][0]).name for x in run.call_args_list]
            self.assertTrue(TOOLCHAIN_DISCOVERY_ONLY.isdisjoint(args))
            for name in TOOLCHAIN_DISCOVERY_ONLY:
                self.assertEqual(self.g.artifacts(P,r['id'])['result'][name]['status'],'DISCOVERED_NOT_QUALIFIED')
    def test_toolchain_timeout_is_audited_and_not_retried(self):
        r=self.queued(kind='toolchain',payload={})
        with patch('admin_gateway.shutil.which',return_value='/usr/bin/git'),patch('admin_gateway.subprocess.run',side_effect=subprocess.TimeoutExpired('git',5)):
            self.assertEqual(self.g.run(P,r['id'])['state'],'RECOVERY_PENDING')
        self.assertIn('TOOLCHAIN_PROBE_TIMEOUT:git',[x['action'] for x in self.g.audit(P,r['id'])])
        with self.assertRaises(ValueError):self.g.run(P,r['id'])
        with self.assertRaises(ValueError):self.g.artifacts(P,r['id'])
    def test_toolchain_real(self):
        r=self.queued(kind='toolchain',payload={}); self.g.run(P,r['id'])
        result=self.g.artifacts(P,r['id'])['result']; self.assertEqual(result['git']['status'],'OK'); self.assertEqual(result['python3']['status'],'OK')
        print('toolchain results:',json.dumps(result,ensure_ascii=False),flush=True)
    def test_delay_real(self):
        r=self.queued(kind='delay_probe',payload={'milliseconds':1500}); t=time.monotonic(); self.g.run(P,r['id']); self.assertGreaterEqual(time.monotonic()-t,1.5)
    def test_all_seven_project_names(self):
        from admin_gateway import PROJECTS
        for project in PROJECTS:
            r=self.g.prepare(project,'scope-test-1','sha256',{'text':project}); self.g.approve(project,r['id'],r['fingerprint']); self.assertEqual(self.g.run(project,r['id'])['state'],'SUCCEEDED')
    def test_capability_truth(self):
        caps=self.g.capabilities(); self.assertEqual(caps['sites']['availability'],'EXTERNAL_BLOCKER');self.assertEqual(caps['remote_executor']['availability'],'NOT_CONNECTED')
if __name__=='__main__':unittest.main(verbosity=2)
