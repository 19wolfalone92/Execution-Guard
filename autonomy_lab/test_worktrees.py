"""Trusted fixture harness only; no agent-controlled subprocess argv."""
import os, subprocess, tempfile, unittest, threading
from pathlib import Path

class WorktreeFixture(unittest.TestCase):
    def test_detached_worktrees_share_baseline_not_writes(self):
        with tempfile.TemporaryDirectory() as temp:
            root=Path(temp); repo=root/'repository'; repo.mkdir(); empty=root/'empty'; empty.mkdir()
            env={'PATH':os.environ['PATH'],'HOME':str(root),'GIT_CONFIG_NOSYSTEM':'1','GIT_CONFIG_GLOBAL':os.devnull,'GIT_TERMINAL_PROMPT':'0','LC_ALL':'C','GIT_AUTHOR_NAME':'Fixture','GIT_AUTHOR_EMAIL':'fixture@example.invalid','GIT_COMMITTER_NAME':'Fixture','GIT_COMMITTER_EMAIL':'fixture@example.invalid'}
            def git(*args,cwd=repo):
                return subprocess.run(['git','-c','core.hooksPath='+os.devnull,*args],cwd=cwd,env=env,check=True,timeout=10,stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True).stdout.strip()
            git('init','--template='+str(empty),'-b','main'); (repo/'fixture.txt').write_text('baseline\n'); git('add','fixture.txt'); git('commit','-m','synthetic baseline'); head=git('rev-parse','HEAD')
            paths=[root/'candidate-a',root/'candidate-b']
            for path in paths: git('worktree','add','--detach',str(path),head)
            barrier=threading.Barrier(2); errors=[]
            def writer(i):
                try:
                    self.assertEqual(git('rev-parse','HEAD',cwd=paths[i]),head); barrier.wait(timeout=5); (paths[i]/'fixture.txt').write_text(f'candidate-{i}\n'); git('add','fixture.txt',cwd=paths[i]); git('commit','-m','synthetic candidate',cwd=paths[i])
                except BaseException as e: errors.append(repr(e))
            ts=[threading.Thread(target=writer,args=(i,)) for i in range(2)]
            for t in ts:t.start()
            for t in ts:t.join(20); self.assertFalse(t.is_alive())
            self.assertEqual(errors,[]); self.assertEqual((repo/'fixture.txt').read_text(),'baseline\n'); self.assertEqual(git('rev-parse','HEAD'),head)
            self.assertNotEqual(git('rev-parse','HEAD',cwd=paths[0]),git('rev-parse','HEAD',cwd=paths[1]))
            for i,path in enumerate(paths): self.assertEqual((path/'fixture.txt').read_text(),f'candidate-{i}\n'); self.assertEqual(git('rev-parse','HEAD^',cwd=path),head)

if __name__=='__main__': unittest.main(verbosity=2)
