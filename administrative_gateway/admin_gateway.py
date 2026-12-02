"""Local owner-operated candidate. No network, no remote MCP or infrastructure privileges."""
import argparse
import hashlib
import json
import os
import shutil
import sqlite3
import stat
import signal
import sys
import subprocess
import time
import uuid
from contextlib import closing, contextmanager
from pathlib import Path

PROJECTS = frozenset({'execution-guard-pro', 'execution-guard-lab', 'execution-guard-github', 'execution-bridge', 'williams-bot', 'williams-ai', 'wolfie-english'})
TOOLS = {'git': ['--version'], 'python3': ['--version'], 'node': ['--version'], 'java': ['-version'], 'gradle': ['--version'], 'cmake': ['--version'], 'ninja': ['--version'], 'adb': ['version'], 'sdkmanager': ['--version']}
KINDS = frozenset({'sha256', 'toolchain', 'delay_probe'})
LEAF_KINDS = frozenset({'sha256', 'delay_probe'})
# These version commands may start a daemon, initialize a runtime or download
# dependencies. Detection only until an authorized process-tree container exists.
TOOLCHAIN_DISCOVERY_ONLY = frozenset({'gradle','adb','sdkmanager'})
# Fixed leaf child: isolated interpreter, no user-supplied program, subprocess,
# file path, or executable. Adapted from the owned-child pidfd/join invariant
# in Lab CP73 unified.py (e4cad4f97ff344aa7912aea6c79a52e12a8cebf8).
LEAF_CODE = """
import hashlib,json,sys,time
p=json.load(sys.stdin)
if p['kind']=='sha256':
    out={'sha256':hashlib.sha256(p['payload']['text'].encode('utf-8')).hexdigest()}
elif p['kind']=='delay_probe':
    time.sleep(p['payload']['milliseconds']/1000)
    out={'milliseconds':p['payload']['milliseconds']}
else:
    raise SystemExit(2)
print(json.dumps(out,sort_keys=True,separators=(',',':')),flush=True)
"""

def leaf_supported():
    return sys.platform=='linux' and hasattr(os,'pidfd_open') and hasattr(signal,'pidfd_send_signal')


def canonical(value):
    return json.dumps(value, sort_keys=True, separators=(',', ':'), ensure_ascii=True, allow_nan=False)

def digest(value):
    return hashlib.sha256(value.encode('utf-8')).hexdigest()

def file_digest(path):
    with open(path, 'rb') as f:
        return hashlib.file_digest(f, 'sha256').hexdigest()

def require(condition, reason):
    if not condition:
        raise ValueError(reason)

def private_directory(path):
    require(os.name == 'posix', 'POSIX owner ACL required; unsupported platform')
    path = Path(path).absolute()
    path.mkdir(mode=0o700, parents=True, exist_ok=True)
    s = path.lstat()
    require(stat.S_ISDIR(s.st_mode) and s.st_uid == os.getuid() and not s.st_mode & 0o077, 'directory must be owner-only, not a symlink')
    return path

def validate(kind, payload):
    require(kind in KINDS and isinstance(payload, dict), 'unsupported operation')
    if kind == 'sha256':
        require(set(payload) == {'text'} and isinstance(payload['text'], str) and len(payload['text'].encode()) <= 4096, 'invalid sha256 payload')
    elif kind == 'delay_probe':
        require(set(payload) == {'milliseconds'} and type(payload['milliseconds']) is int and 0 <= payload['milliseconds'] <= 5000, 'invalid delay')
    else:
        require(payload == {}, 'toolchain accepts no parameters')

class Gateway:
    def __init__(self, directory):
        self.directory = private_directory(directory)
        self.path = self.directory / 'gateway.sqlite3'
        if self.path.exists() or self.path.is_symlink():
            s = self.path.lstat()
            require(stat.S_ISREG(s.st_mode) and s.st_uid == os.getuid() and not s.st_mode & 0o077, 'unsafe database')
        else:
            fd = os.open(self.path, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
            os.close(fd)
        with self.tx() as c:
            c.execute('CREATE TABLE IF NOT EXISTS jobs(id TEXT PRIMARY KEY, project TEXT NOT NULL, ikey TEXT NOT NULL, kind TEXT NOT NULL, payload TEXT NOT NULL, fingerprint TEXT NOT NULL, state TEXT NOT NULL, expires REAL NOT NULL, lease TEXT, deadline REAL, result TEXT, sha TEXT, UNIQUE(project,ikey))')
            c.execute('CREATE TABLE IF NOT EXISTS audit(seq INTEGER PRIMARY KEY, job TEXT NOT NULL, action TEXT NOT NULL, at REAL NOT NULL)')
    @contextmanager
    def tx(self):
        c = sqlite3.connect(self.path, timeout=15, isolation_level=None)
        c.row_factory = sqlite3.Row
        try:
            c.execute('BEGIN IMMEDIATE')
            yield c
            c.commit()
        except BaseException:
            c.rollback()
            raise
        finally:
            c.close()
    def _row(self, c, project, job):
        require(project in PROJECTS, 'project denied')
        row = c.execute('SELECT * FROM jobs WHERE project=? AND id=?', (project, job)).fetchone()
        require(row is not None, 'job not found in project')
        return dict(row)
    def _audit(self, c, job, action):
        c.execute('INSERT INTO audit(job,action,at) VALUES (?,?,?)', (job, action, time.time()))
    def prepare(self, project, key, kind, payload, ttl=300):
        require(project in PROJECTS, 'project denied')
        require(isinstance(key, str) and 8 <= len(key) <= 64 and key.isascii() and all(x.isalnum() or x in '-_' for x in key), 'invalid key')
        require(type(ttl) is int and 1 <= ttl <= 900, 'invalid approval TTL')
        validate(kind, payload)
        body = canonical(payload)
        fp = digest(canonical([project, kind, payload]))
        with self.tx() as c:
            old = c.execute('SELECT * FROM jobs WHERE project=? AND ikey=?', (project, key)).fetchone()
            if old:
                require(old['fingerprint'] == fp, 'idempotency conflict')
                return dict(old)
            job = str(uuid.uuid4())
            c.execute('INSERT INTO jobs(id,project,ikey,kind,payload,fingerprint,state,expires) VALUES (?,?,?,?,?,?,?,?)', (job, project, key, kind, body, fp, 'PREPARED', time.time()+ttl))
            self._audit(c, job, 'PREPARED')
            return self._row(c, project, job)
    def approve(self, project, job, fingerprint):
        with self.tx() as c:
            r = self._row(c, project, job)
            require(r['state'] == 'PREPARED' and r['expires'] >= time.time() and r['fingerprint'] == fingerprint, 'approval denied')
            c.execute("UPDATE jobs SET state='QUEUED' WHERE id=?", (job,))
            self._audit(c, job, 'APPROVED_QUEUED')
            return self._row(c, project, job)
    def status(self, project, job):
        with self.tx() as c:
            return self._row(c, project, job)
    def cancel(self, project, job):
        with self.tx() as c:
            r = self._row(c, project, job)
            if r['state'] in ('CANCEL_REQUESTED','CANCELLED'):
                return r
            if r['state']=='RUNNING' and r['kind'] in LEAF_KINDS and leaf_supported():
                c.execute("UPDATE jobs SET state='CANCEL_REQUESTED' WHERE id=?", (job,))
                self._audit(c, job, 'CANCEL_REQUESTED')
            else:
                require(r['state'] in ('PREPARED','QUEUED'), 'running cancellation unsupported or terminal')
                c.execute("UPDATE jobs SET state='CANCELLED' WHERE id=?", (job,))
                self._audit(c, job, 'CANCELLED')
            return self._row(c, project, job)
    def recover(self):
        with self.tx() as c:
            rows = c.execute("SELECT id FROM jobs WHERE state IN ('RUNNING','CANCEL_REQUESTED') AND deadline<?", (time.time(),)).fetchall()
            for r in rows:
                c.execute("UPDATE jobs SET state='RECOVERY_PENDING' WHERE id=?", (r['id'],))
                self._audit(c, r['id'], 'LEASE_LOST_NO_RETRY_NO_TERMINATION_PROOF')
            return len(rows)
    def claim(self, project, job):
        with self.tx() as c:
            r = self._row(c, project, job)
            require(r['state'] == 'QUEUED' and r['expires'] >= time.time(), 'not claimable or authorization expired')
            lease = uuid.uuid4().hex
            c.execute("UPDATE jobs SET state='RUNNING',lease=?,deadline=? WHERE id=?", (lease, time.time()+75, job))
            self._audit(c, job, 'CLAIMED')
            return self._row(c, project, job)
    def finish(self, project, job, lease, result, success):
        with self.tx() as c:
            r = self._row(c, project, job)
            require(r['state'] == 'RUNNING' and r['lease'] == lease and r['deadline'] >= time.time(), 'lease lost')
            require(not success or r['kind'] not in LEAF_KINDS, 'leaf success requires owned supervisor join')
            body = canonical(result)
            c.execute('UPDATE jobs SET state=?,result=?,sha=?,lease=NULL WHERE id=?', ('SUCCEEDED' if success else 'FAILED',body,digest(body),job))
            self._audit(c, job, 'FINISHED' if success else 'FAILED')
            return self._row(c, project, job)
    def _leaf_state(self, project, job, lease):
        r=self.status(project,job)
        require(r['lease']==lease and r['state'] in ('RUNNING','CANCEL_REQUESTED') and r['deadline']>=time.time(), 'execution fence lost')
        return r['state']
    def _leaf_finish(self, project, job, lease, result, returncode, killed):
        # Only the owning supervisor calls this after its Popen.wait returned.
        with self.tx() as c:
            r=self._row(c,project,job)
            require(r['lease']==lease and r['state'] in ('RUNNING','CANCEL_REQUESTED') and r['deadline']>=time.time(), 'execution fence lost')
            cancelled=r['state']=='CANCEL_REQUESTED'
            require(not killed or cancelled, 'unexpected termination')
            state='CANCELLED' if cancelled else ('SUCCEEDED' if returncode==0 and result is not None else 'FAILED')
            evidence={'execution_id':lease,'returncode':returncode,'pidfd_join':True,'containment':'fixed_leaf_no_spawn','cancel_signal_sent':killed}
            body=canonical({'termination':evidence} if cancelled or state=='FAILED' else result)
            self._audit(c,job,'TERMINATION_CONFIRMED')
            c.execute('UPDATE jobs SET state=?,result=?,sha=?,lease=NULL WHERE id=?',(state,body,digest(body),job))
            self._audit(c,job,state)
            return self._row(c,project,job)
    def _pending(self, project, job, lease, reason=None):
        with self.tx() as c:
            r=self._row(c,project,job)
            if r['lease']==lease and r['state'] in ('RUNNING','CANCEL_REQUESTED'):
                c.execute("UPDATE jobs SET state='RECOVERY_PENDING' WHERE id=?",(job,))
                self._audit(c,job,'RECOVERY_PENDING_NO_RETRY')
                if reason is not None: self._audit(c,job,reason)
            return self._row(c,project,job)
    def _run_leaf(self, project, job, r, payload):
        lease=r['lease']; proc=None; fd=None; killed=False
        try:
            require(leaf_supported(),'pidfd required for fixed leaf')
            # Parent owns the process handle exclusively; never reopen a stored PID.
            proc=subprocess.Popen([sys.executable,'-I','-S','-c',LEAF_CODE],cwd=self.directory,
                env={'PATH':os.defpath,'LANG':'C','HOME':str(self.directory)},stdin=subprocess.PIPE,
                stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,start_new_session=True)
            fd=os.pidfd_open(proc.pid)
            proc.stdin.write(canonical({'kind':r['kind'],'payload':payload}).encode())
            proc.stdin.close()
            deadline=time.monotonic()+10
            while proc.poll() is None:
                state=self._leaf_state(project,job,lease)
                if state=='CANCEL_REQUESTED':
                    try: signal.pidfd_send_signal(fd,signal.SIGKILL); killed=True
                    except ProcessLookupError: pass # exited before signal; wait below
                    break
                require(time.monotonic()<deadline,'leaf timeout')
                time.sleep(.01)
            rc=proc.wait(timeout=5)
            raw=proc.stdout.read(4097)
            require(len(raw)<=4096,'result exceeds limit')
            result=json.loads(raw) if rc==0 else None
            return self._leaf_finish(project,job,lease,result,rc,killed)
        except BaseException:
            # No retry or success after uncertain termination; even if cleanup
            # succeeds, recovery remains pending until explicitly reconciled.
            if proc is not None:
                try:
                    if proc.poll() is None:
                        if fd is not None: signal.pidfd_send_signal(fd,signal.SIGKILL)
                        else: proc.kill() # still the owned unreaped direct child
                    proc.wait(timeout=5)
                except (OSError,subprocess.TimeoutExpired): pass
            return self._pending(project,job,lease)
        finally:
            if fd is not None: os.close(fd)
            if proc is not None:
                if proc.stdin is not None and not proc.stdin.closed: proc.stdin.close()
                if proc.stdout is not None: proc.stdout.close()
    def run(self, project, job):
        # No physical-stop claim for arbitrary toolchains; only the fixed leaf
        # interpreter is cancellable. Never silently rerun a lost execution.
        r = self.claim(project, job)
        try:
            payload = json.loads(r['payload'])
            validate(r['kind'], payload)
            require(digest(canonical([project,r['kind'],payload])) == r['fingerprint'], 'payload integrity mismatch')
        except Exception as e:
            return self.finish(project,job,r['lease'],{'error_type':type(e).__name__},False)
        if r['kind'] in LEAF_KINDS:
            return self._run_leaf(project,job,r,payload)
        try:
            result = {}
            for name,args in TOOLS.items():
                executable = shutil.which(name, path=os.defpath + ':/usr/local/bin')
                if not executable:
                    result[name] = {'status':'NOT_FOUND'}
                    continue
                if name in TOOLCHAIN_DISCOVERY_ONLY:
                    result[name] = {'status':'DISCOVERED_NOT_QUALIFIED','version_verified':False}
                    continue
                try:
                    p = subprocess.run([executable,*args], cwd=self.directory, env={'PATH':os.defpath+':/usr/local/bin','LANG':'C','HOME':str(self.directory)}, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, timeout=5, check=False)
                    result[name] = {'status':'OK' if p.returncode==0 else 'FAILED','exit_code':p.returncode,'version':p.stdout[:2048].decode(errors='replace')}
                except subprocess.TimeoutExpired:
                    # subprocess.run waits for its direct child, not necessarily
                    # descendants. Do not mark the operation terminal or retry.
                    return self._pending(project,job,r['lease'],'TOOLCHAIN_PROBE_TIMEOUT:'+name)
                except OSError:
                    result[name] = {'status':'FAILED_TO_START'}
            return self.finish(project,job,r['lease'],result,True)
        except Exception:
            return self._pending(project,job,r['lease'])
    def artifacts(self, project, job):
        r = self.status(project, job)
        require(r['result'] is not None and digest(r['result']) == r['sha'], 'result integrity unavailable or mismatch')
        return {'result':json.loads(r['result']),'sha256':r['sha']}
    def audit(self, project, job):
        with self.tx() as c:
            self._row(c, project, job)
            return [dict(x) for x in c.execute('SELECT seq,action,at FROM audit WHERE job=? ORDER BY seq',(job,))]
    def capabilities(self):
        return {'local':{'operations':sorted(KINDS),'mode':'LOCAL_OWNER','availability':'AVAILABLE','auth':'POSIX filesystem owner; not remote OAuth','running_cancel_operations':sorted(LEAF_KINDS) if leaf_supported() else [],'containment':'fixed_leaf_no_spawn; no arbitrary process-tree guarantee'},'sites':{'availability':'EXTERNAL_BLOCKER'},'github':{'availability':'NOT_SUPPORTED_IN_LOCAL_ADAPTER'},'remote_executor':{'availability':'NOT_CONNECTED'},'deployment':{'availability':'NOT_SUPPORTED'}}
    def backup(self, directory):
        dest = private_directory(directory) / 'gateway.sqlite3'
        require(dest != self.path and not dest.exists() and not dest.is_symlink(), 'backup destination must be new')
        temporary = dest.with_name('.backup-'+uuid.uuid4().hex)
        fd = os.open(temporary,os.O_CREAT|os.O_EXCL|os.O_WRONLY,0o600); os.close(fd)
        try:
            with closing(sqlite3.connect(self.path)) as src, closing(sqlite3.connect(temporary)) as dst:
                src.backup(dst)
                require(dst.execute('PRAGMA integrity_check').fetchone()[0]=='ok','backup corrupt')
            sha = file_digest(temporary)
            with temporary.open('rb') as f: os.fsync(f.fileno())
            os.link(temporary,dest)  # Atomic no-overwrite publication.
            fd=os.open(dest.parent,os.O_RDONLY|os.O_DIRECTORY)
            try: os.fsync(fd)
            finally: os.close(fd)
            require(file_digest(dest)==sha,'published backup digest mismatch')
            return {'path':str(dest),'sha256':sha}
        finally:
            temporary.unlink(missing_ok=True)
    @staticmethod
    def restore_isolated(backup, expected, directory):
        source = Path(backup)
        require(file_digest(source)==expected,'backup digest mismatch')
        dest = private_directory(directory) / 'gateway.sqlite3'
        require(not dest.exists() and not dest.is_symlink(),'restore target exists')
        temporary=dest.with_name('.restore-'+uuid.uuid4().hex)
        fd = os.open(temporary,os.O_CREAT|os.O_EXCL|os.O_WRONLY,0o600)
        try:
            with os.fdopen(fd,'wb') as out, source.open('rb') as inp:
                shutil.copyfileobj(inp,out)
                out.flush(); os.fsync(out.fileno())
            require(file_digest(temporary)==expected,'restore digest mismatch')
            with closing(sqlite3.connect(temporary)) as c, c:
                require(c.execute('PRAGMA integrity_check').fetchone()[0]=='ok','restore corrupt')
                # Never reactivate approvals or running/queued tasks from a snapshot.
                c.execute("UPDATE jobs SET state='UNKNOWN',lease=NULL WHERE state IN ('PREPARED','QUEUED')")
                c.execute("UPDATE jobs SET state='RECOVERY_PENDING' WHERE state IN ('RUNNING','CANCEL_REQUESTED')")
            with temporary.open('rb') as f: os.fsync(f.fileno())
            os.link(temporary,dest)
            fd=os.open(dest.parent,os.O_RDONLY|os.O_DIRECTORY)
            try: os.fsync(fd)
            finally: os.close(fd)
        finally:
            temporary.unlink(missing_ok=True)
        return Gateway(directory)

def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('--state',required=True); p.add_argument('action',choices=['capabilities','prepare','approve','status','run','cancel','artifacts','audit','recover','backup','restore'])
    p.add_argument('--project',default='execution-guard-pro'); p.add_argument('--job'); p.add_argument('--key'); p.add_argument('--kind'); p.add_argument('--payload',default='{}'); p.add_argument('--fingerprint'); p.add_argument('--destination'); p.add_argument('--backup-file'); p.add_argument('--sha256')
    a=p.parse_args(); g=Gateway(a.state)
    if a.action=='prepare': result=g.prepare(a.project,a.key,a.kind,json.loads(a.payload))
    elif a.action=='approve': result=g.approve(a.project,a.job,a.fingerprint)
    elif a.action in ('status','run','cancel','artifacts','audit'): result=getattr(g,a.action)(a.project,a.job)
    elif a.action=='backup': result=g.backup(a.destination)
    elif a.action=='restore': result={'restored':str(g.restore_isolated(a.backup_file,a.sha256,a.destination).path)}
    else: result=getattr(g,a.action)()
    print(json.dumps(result,ensure_ascii=False,indent=2))
if __name__=='__main__': main()
