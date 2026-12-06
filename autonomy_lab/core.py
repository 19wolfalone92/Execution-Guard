"""Offline reference coordinator. Trusted host only, no agent code or network execution.
Not a security boundary against a process with filesystem/SQLite access.
"""
from __future__ import annotations
import contextlib
import hashlib
import json
import re
import sqlite3
import time
import uuid
from dataclasses import dataclass
from pathlib import Path

ROLES = {'owner':'Owner', 'manager':'Manager', 'planner':'Planner', 'researcher':'Researcher',
         'engineer-a':'Engineer','engineer-b':'Engineer','tester':'Tester','reviewer':'Reviewer',
         'governor':'Resource Governor','release':'Release Authority'}
KINDS = {'fact','hypothesis','constraint','pending','experiment','rejected','skill'}
MAX_INPUT = 8192
MAX_ATTEMPTS = 3
MAX_LEASE = 30
UNIT_COST = 1
MAX_OUTPUT = 65536
MAX_TASKS = 64
MAX_PROJECTS = 32
GLOBAL_BUDGET = 128
MAX_MEMORY = 256

class Denied(Exception): pass

def require(ok, why):
    if not ok: raise Denied(why)

def canonical(x):
    return json.dumps(x, sort_keys=True, separators=(',', ':'), ensure_ascii=True, allow_nan=False)

def digest(x): return hashlib.sha256(canonical(x).encode()).hexdigest()

def token(x):
    require(isinstance(x,str) and re.fullmatch(r'[a-z0-9][a-z0-9_-]{0,63}',x),'invalid identifier')
    return x

@dataclass(frozen=True)
class Lease:
    project: str
    task: str
    actor: str
    generation: int
    fence: int
    head: str
    revision: int

class Platform:
    def __init__(self, path, workspace, clock=time.time):
        self.path = str(path); self.root = Path(workspace).resolve(); self.root.mkdir(parents=True,exist_ok=True)
        self.clock=clock
        self.db=sqlite3.connect(self.path,timeout=5,isolation_level=None)
        self.db.row_factory=sqlite3.Row
        self.db.execute('PRAGMA foreign_keys=ON'); self.db.execute('PRAGMA journal_mode=WAL'); self.db.execute('PRAGMA synchronous=FULL')
        self.db.executescript('''
        CREATE TABLE IF NOT EXISTS control(id INTEGER PRIMARY KEY CHECK(id=1), stopped INTEGER, generation INTEGER, fence INTEGER, tick REAL, spent INTEGER);
        INSERT OR IGNORE INTO control VALUES(1,0,1,0,0,0);
        CREATE TABLE IF NOT EXISTS project(id TEXT PRIMARY KEY, head TEXT, revision INTEGER, budget INTEGER, spent INTEGER DEFAULT 0, constraints TEXT, members TEXT, status TEXT DEFAULT 'ACTIVE');
        CREATE TABLE IF NOT EXISTS task(id TEXT PRIMARY KEY, project TEXT REFERENCES project(id), idem TEXT, spec TEXT, head TEXT, revision INTEGER, state TEXT, attempts INTEGER DEFAULT 0, actor TEXT, generation INTEGER, fence INTEGER, expires REAL, artifact TEXT, artifact_hash TEXT, tested_by TEXT, reviewed_by TEXT, test_hash TEXT, verdict TEXT, UNIQUE(project,idem));
        CREATE TABLE IF NOT EXISTS memory(id INTEGER PRIMARY KEY,project TEXT REFERENCES project(id),kind TEXT,body TEXT,evidence TEXT,actor TEXT, UNIQUE(project,kind,body,evidence));
        CREATE TABLE IF NOT EXISTS event(seq INTEGER PRIMARY KEY,project TEXT,kind TEXT,data TEXT);
        ''')
    def close(self): self.db.close()
    @contextlib.contextmanager
    def tx(self):
        self.db.execute('BEGIN IMMEDIATE')
        try: yield; self.db.execute('COMMIT')
        except BaseException: self.db.execute('ROLLBACK'); raise
    def role(self, actor, *roles):
        require(ROLES.get(actor) in roles,'role denied')
    def row(self,sql,args=()): return self.db.execute(sql,args).fetchone()
    def event(self,p,k,d): self.db.execute('INSERT INTO event(project,kind,data) VALUES(?,?,?)',(p,k,canonical(d)))
    def now(self):
        # Fail closed on backwards clock within this database; not external antirollback.
        t=self.clock(); require(isinstance(t,(int,float)) and 0<=t<1e12,'invalid clock')
        last=self.row('SELECT tick FROM control WHERE id=1')[0]; require(t>=last,'clock rollback')
        self.db.execute('UPDATE control SET tick=? WHERE id=1',(t,)); return t
    def active(self):
        c=self.row('SELECT * FROM control WHERE id=1'); require(not c['stopped'],'global STOP'); return c
    def project(self,p):
        r=self.row('SELECT * FROM project WHERE id=?',(token(p),)); require(r is not None,'unknown project'); return r
    def access(self,actor,p):
        pr=self.project(p); require(actor=='owner' or actor in json.loads(pr['members']),'project scope denied'); return pr
    def create_project(self,actor,p,head,budget,constraints,members=None):
        self.role(actor,'Owner'); token(p); require(re.fullmatch(r'[a-f0-9]{40}',head) is not None,'invalid HEAD')
        require(type(budget) is int and 0<budget<=1000,'budget'); require(len(canonical(constraints))<=MAX_INPUT,'constraints size')
        members=[] if members is None else members
        require(type(members) is list and all(x in ROLES for x in members),'members'); require(constraints=={'fixture_only':True,'production':False,'network':False},'fixture-only policy required')
        with self.tx():
            self.active(); self.now(); require(self.row('SELECT count(*) FROM project')[0]<MAX_PROJECTS,'project cap'); self.db.execute('INSERT INTO project(id,head,revision,budget,constraints,members) VALUES(?,?,0,?,?,?)',(p,head,budget,canonical(constraints),canonical(sorted(set(members))))); self.event(p,'project',{'head':head,'budget':budget})
    def submit(self,actor,p,idem,spec,head,revision):
        self.role(actor,'Manager','Planner'); token(idem); validate_spec(spec)
        with self.tx():
            self.active(); self.now(); pr=self.access(actor,p)
            require(pr['status']=='ACTIVE' and pr['head']==head and pr['revision']==revision,'stale project')
            old=self.row('SELECT * FROM task WHERE project=? AND idem=?',(p,idem))
            if old:
                require(old['spec']==canonical(spec) and old['head']==head and old['revision']==revision,'idempotency conflict'); return old['id']
            require(self.row('SELECT count(*) FROM task WHERE project=?',(p,))[0]<MAX_TASKS,'task cap'); require(pr['spent']<pr['budget'],'budget exhausted'); tid=uuid.uuid4().hex; self.db.execute('INSERT INTO task(id,project,idem,spec,head,revision,state) VALUES(?,?,?,?,?,?,?)',(tid,p,idem,canonical(spec),head,revision,'QUEUED')); self.event(p,'queued',{'task':tid}); return tid
    def task(self,p,t):
        require(isinstance(t,str) and re.fullmatch(r'[a-f0-9]{32}',t),'invalid task'); r=self.row('SELECT * FROM task WHERE project=? AND id=?',(p,t)); require(r is not None,'unknown task/project'); return r
    def recover(self,actor):
        self.role(actor,'Manager','Resource Governor'); n=0
        with self.tx():
            control=self.active(); now=self.now()
            for r in self.db.execute("SELECT * FROM task WHERE state='RUNNING' AND expires<=?",(now,)).fetchall():
                project=self.project(r['project'])
                if actor not in json.loads(project['members']): continue
                can_retry=(
                    r['attempts']<MAX_ATTEMPTS
                    and project['spent']+UNIT_COST<=project['budget']
                    and control['spent']+UNIT_COST<=GLOBAL_BUDGET
                )
                state='QUEUED' if can_retry else 'REJECTED'
                self.db.execute('UPDATE task SET state=?,actor=NULL,expires=NULL WHERE id=?',(state,r['id'])); self.event(r['project'],'expired',{'task':r['id'],'state':state}); n+=1
        return n
    def claim(self,actor,p,t,ttl=10):
        self.role(actor,'Engineer'); require(type(ttl) is int and 0<ttl<=MAX_LEASE,'ttl')
        with self.tx():
            c=self.active(); now=self.now(); pr=self.access(actor,p); r=self.task(p,t)
            require(pr['status']=='ACTIVE' and r['state']=='QUEUED','not queued'); require((r['head'],r['revision'])==(pr['head'],pr['revision']),'stale task')
            require(r['attempts']<MAX_ATTEMPTS,'attempt cap'); require(pr['spent']+UNIT_COST<=pr['budget'] and c['spent']+UNIT_COST<=GLOBAL_BUDGET,'budget exhausted')
            # one active lease per engineer; separate project tasks may run in parallel
            require(self.row("SELECT 1 FROM task WHERE actor=? AND state='RUNNING'",(actor,)) is None,'actor busy')
            fence=c['fence']+1; self.db.execute('UPDATE control SET fence=?,spent=spent+1 WHERE id=1',(fence,)); self.db.execute('UPDATE project SET spent=spent+? WHERE id=?',(UNIT_COST,p))
            self.db.execute("UPDATE task SET state='RUNNING',attempts=attempts+1,actor=?,generation=?,fence=?,expires=? WHERE id=?",(actor,c['generation'],fence,now+ttl,t)); self.event(p,'claimed',{'task':t,'actor':actor,'fence':fence}); return Lease(p,t,actor,c['generation'],fence,r['head'],r['revision'])
    def live(self,actor,l):
        require(type(l) is Lease and type(l.generation) is int and type(l.fence) is int and type(l.revision) is int,'lease schema'); self.role(actor,'Engineer'); c=self.active(); now=self.now(); pr=self.access(actor,l.project); r=self.task(l.project,l.task)
        require(actor==l.actor==r['actor'] and r['state']=='RUNNING' and c['generation']==r['generation']==l.generation and r['fence']==l.fence and r['expires']>now,'stale lease')
        require(pr['status']=='ACTIVE' and (pr['head'],pr['revision'])==(l.head,l.revision)==(r['head'],r['revision']),'stale head/revision'); return r,now
    def heartbeat(self,actor,l,ttl=10):
        require(type(ttl) is int and 0<ttl<=MAX_LEASE,'ttl')
        with self.tx():
            r,now=self.live(actor,l); self.db.execute('UPDATE task SET expires=? WHERE id=?',(now+ttl,l.task)); self.event(l.project,'heartbeat',{'task':l.task,'fence':l.fence})
    def finish(self,actor,l,result):
        validate_result(result)
        # Bind the stored bytes, candidate check and digest to a single serialized result.
        raw=canonical(result)
        candidate=json.loads(raw)
        validate_result(candidate)
        h=hashlib.sha256(raw.encode()).hexdigest()
        with self.tx():
            r,_=self.live(actor,l); require(candidate['algorithm']==json.loads(r['spec'])['algorithm'],'candidate mismatch')
            self.db.execute("UPDATE task SET state='SUBMITTED',artifact=?,artifact_hash=?,expires=NULL WHERE id=?",(raw,h,l.task)); self.event(l.project,'submitted',{'task':l.task,'hash':h}); return h
    def test_candidate(self,actor,p,t):
        self.role(actor,'Tester')
        with self.tx():
            self.active(); self.now(); pr=self.access(actor,p); r=self.task(p,t)
            require(r['state']=='SUBMITTED' and r['actor']!=actor,'independent review required'); require(pr['status']=='ACTIVE' and (pr['head'],pr['revision'])==(r['head'],r['revision']),'stale candidate')
            raw=json.loads(r['artifact']); require(digest(raw)==r['artifact_hash'],'artifact integrity')
            report=evaluate(json.loads(r['spec']),raw); h=digest(report)
            self.db.execute("UPDATE task SET state='TESTED',tested_by=?,test_hash=?,verdict=? WHERE id=?",(actor,h,canonical(report),t)); self.event(p,'tested',{'task':t,'report':report,'hash':h}); return report
    def review(self,actor,p,t):
        self.role(actor,'Reviewer')
        with self.tx():
            self.active(); self.now(); pr=self.access(actor,p); r=self.task(p,t)
            require(r['state']=='TESTED' and actor not in (r['actor'],r['tested_by']),'independent review required'); require(pr['status']=='ACTIVE' and (pr['head'],pr['revision'])==(r['head'],r['revision']),'stale candidate')
            raw=json.loads(r['artifact']); report=json.loads(r['verdict']); require(digest(raw)==r['artifact_hash'] and digest(report)==r['test_hash'] and report==evaluate(json.loads(r['spec']),raw),'evidence mismatch')
            self.db.execute("UPDATE task SET state='REVIEWED',reviewed_by=? WHERE id=?",(actor,t)); self.event(p,'reviewed',{'task':t,'hash':r['test_hash']}); return report
    def decide(self,actor,p,t):
        self.role(actor,'Release Authority')
        with self.tx():
            self.active(); self.now(); pr=self.access(actor,p); r=self.task(p,t)
            require(r['state']=='REVIEWED' and actor not in (r['actor'],r['tested_by'],r['reviewed_by']),'separate release required'); require(pr['status']=='ACTIVE' and (pr['head'],pr['revision'])==(r['head'],r['revision']),'stale release')
            raw=json.loads(r['artifact']); report=json.loads(r['verdict']); require(digest(raw)==r['artifact_hash'] and digest(report)==r['test_hash'] and report==evaluate(json.loads(r['spec']),raw),'evidence mismatch')
            state='ACCEPTED' if report['pass'] else 'REJECTED'; self.db.execute('UPDATE task SET state=? WHERE id=?',(state,t));
            if state=='ACCEPTED':
                require(self.db.execute('UPDATE project SET revision=revision+1 WHERE id=? AND head=? AND revision=?',(p,r['head'],r['revision'])).rowcount==1,'checkpoint CAS')
                # old queued/running/reviewed work cannot survive accepted revision
                self.db.execute("UPDATE task SET state='CANCELLED',expires=NULL WHERE project=? AND id<>? AND state IN ('QUEUED','RUNNING','SUBMITTED','TESTED','REVIEWED')",(p,t))
            self.db.execute('INSERT OR IGNORE INTO memory(project,kind,body,evidence,actor) VALUES(?,?,?,?,?)',(p,'experiment' if report['pass'] else 'rejected',canonical(report),r['test_hash'],actor))
            self.event(p,'decision',{'task':t,'state':state,'hash':r['test_hash']}); return state
    def cancel(self,actor,p,t):
        self.role(actor,'Owner','Manager','Resource Governor')
        with self.tx():
            self.now(); self.access(actor,p); r=self.task(p,t); require(r['state'] in ('QUEUED','RUNNING','SUBMITTED','TESTED','REVIEWED'),'terminal'); self.db.execute("UPDATE task SET state='CANCELLED',expires=NULL WHERE id=?",(t,)); self.event(p,'cancelled',{'task':t})
    def stop(self,actor):
        self.role(actor,'Owner')
        with self.tx():
            # STOP intentionally does not depend on clock monotonicity.
            self.db.execute('UPDATE control SET stopped=1,generation=generation+1 WHERE id=1'); self.db.execute("UPDATE task SET state='CANCELLED',expires=NULL WHERE state IN ('QUEUED','RUNNING','SUBMITTED','TESTED','REVIEWED')"); self.event(None,'STOP',{})
    def resume(self,actor):
        self.role(actor,'Owner')
        with self.tx(): self.now(); self.db.execute('UPDATE control SET stopped=0,generation=generation+1 WHERE id=1'); self.event(None,'RESUME',{})
    def revoke(self,actor,p):
        self.role(actor,'Owner')
        with self.tx():
            self.project(p); self.db.execute("UPDATE project SET status='REVOKED' WHERE id=?",(p,)); self.db.execute("UPDATE task SET state='CANCELLED',expires=NULL WHERE project=? AND state IN ('QUEUED','RUNNING','SUBMITTED','TESTED','REVIEWED')",(p,)); self.event(p,'REVOKED',{})
    def reconcile(self,actor,p,expected_head,expected_revision,new_head):
        self.role(actor,'Owner'); require(re.fullmatch(r'[a-f0-9]{40}',new_head) is not None,'invalid HEAD')
        with self.tx():
            self.active(); self.now(); require(self.db.execute('UPDATE project SET head=?,revision=revision+1 WHERE id=? AND head=? AND revision=?',(new_head,p,expected_head,expected_revision)).rowcount==1,'checkpoint CAS'); self.db.execute("UPDATE task SET state='CANCELLED',expires=NULL WHERE project=? AND state IN ('QUEUED','RUNNING','SUBMITTED','TESTED','REVIEWED')",(p,)); self.event(p,'reconciled',{'head':new_head})
    def remember(self,actor,p,kind,body,evidence=None):
        self.role(actor,'Researcher','Reviewer','Owner','Release Authority'); require(kind in KINDS-{'experiment','rejected'} and isinstance(body,str) and 0<len(body)<=MAX_INPUT,'memory format')
        # Facts and skills require an accepted reviewed experiment. Constraints require owner.
        with self.tx():
            self.active(); self.now(); self.access(actor,p)
            if kind=='constraint': self.role(actor,'Owner')
            if kind in ('fact','skill'):
                self.role(actor,'Reviewer','Release Authority'); r=self.row("SELECT * FROM task WHERE project=? AND state='ACCEPTED' AND test_hash=?",(p,evidence)); require(r is not None,'verified evidence required'); require(body==r['verdict'] and digest(json.loads(body))==r['test_hash'] and digest(json.loads(r['artifact']))==r['artifact_hash'] and json.loads(body)==evaluate(json.loads(r['spec']),json.loads(r['artifact'])),'fact must be exact verified report')
            require(self.row('SELECT count(*) FROM memory WHERE project=?',(p,))[0]<MAX_MEMORY,'memory cap')
            self.db.execute('INSERT OR IGNORE INTO memory(project,kind,body,evidence,actor) VALUES(?,?,?,?,?)',(p,kind,body,evidence or '',actor)); self.event(p,'memory',{'kind':kind,'hash':digest(body)})
    def search(self,actor,p,query):
        self.role(actor,*ROLES.values()); self.access(actor,p); require(isinstance(query,str) and len(query)<=256,'query'); return [dict(r) for r in self.db.execute('SELECT kind,body,evidence FROM memory WHERE project=? AND instr(body,?)>0 ORDER BY id LIMIT 100',(p,query))]
    def next_spec(self,actor,p):
        self.role(actor,'Manager','Planner'); self.active(); pr=self.access(actor,p)
        if pr['status']!='ACTIVE' or pr['spent']>=pr['budget'] or self.row('SELECT spent FROM control WHERE id=1')[0]>=GLOBAL_BUDGET or self.row("SELECT 1 FROM task WHERE project=? AND state IN ('QUEUED','RUNNING','SUBMITTED','TESTED','REVIEWED','ACCEPTED')",(p,)): return None
        tried={json.loads(r[0])['algorithm'] for r in self.db.execute('SELECT spec FROM task WHERE project=?',(p,))}
        return FixtureProvider().propose({'tried':sorted(tried)})
    def run_fixture(self,actor,l):
        # Trusted finite built-in operation only. No shell, eval, subprocess, dynamic module or path from model.
        with self.tx(): r,_=self.live(actor,l); spec=json.loads(r['spec'])
        output=compute(spec['algorithm']); result={'algorithm':spec['algorithm'],'outputs':output}
        # Isolated output directories, not OS-level containment. Unique fence prevents reuse.
        dest=self.root/l.project/l.task/str(l.fence); dest.mkdir(parents=True,exist_ok=False)
        (dest/'result.json').write_text(canonical(result),encoding='utf-8'); return self.finish(actor,l,result)

def validate_spec(spec):
    require(type(spec) is dict and set(spec)=={'algorithm','fixture'} and spec['algorithm'] in ('baseline','set','broken') and spec['fixture']=='membership-v1','unknown operation')

def validate_result(result):
    require(type(result) is dict and set(result)=={'algorithm','outputs'} and result['algorithm'] in ('baseline','set','broken'),'result schema')
    require(type(result['outputs']) is list and len(result['outputs'])==256 and all(type(x) is bool for x in result['outputs']) and len(canonical(result))<=MAX_OUTPUT,'output bounds')

# Trusted fixed evaluator: no agent-selected test corpus, commands or metrics.
VALUES=tuple((i*37)%4096 for i in range(2048)); QUERIES=tuple((i*113)%8192 for i in range(256))
FIXTURE_HASH=digest({'values':VALUES,'queries':QUERIES,'contract':'membership-v1'})
def compute(alg):
    if alg=='baseline': return [q in VALUES for q in QUERIES]
    if alg=='set':
        lookup=set(VALUES); return [q in lookup for q in QUERIES]
    if alg=='broken': return [True]*len(QUERIES)
    raise Denied('unknown algorithm')

def evaluate(spec,result):
    validate_spec(spec); validate_result(result)
    # Independent reference, includes separate fixed negative and edge fixtures.
    expected=[any(q==v for v in VALUES) for q in QUERIES]; a=spec['algorithm']
    correct=result['outputs']==expected and result['algorithm']==a and compute(a)==expected
    # Deterministic work bound, not an actual CPU quota. Baseline comparisons counted exactly.
    baseline=sum(next((i+1 for i,v in enumerate(VALUES) if v==q),len(VALUES)) for q in QUERIES)
    bound=len(VALUES)+len(QUERIES) if a=='set' else baseline
    return {'fixture_hash':FIXTURE_HASH,'candidate_hash':digest(result),'algorithm':a,'correct':correct,'work_proxy':bound,'baseline_proxy':baseline,'pass':correct and bound<baseline}

class LLMProvider:
    """No provider can acquire permissions or execute proposals. Backends disabled by default."""
    def propose(self,context): raise Denied('provider not qualified')
class FixtureProvider(LLMProvider):
    def propose(self,context):
        require(type(context) is dict and set(context)=={'tried'},'context schema')
        return next(({'algorithm':a,'fixture':'membership-v1'} for a in ('broken','set') if a not in context['tried']),None)
class HermesAdapter(LLMProvider): pass
class FreeTokenAdapter(LLMProvider): pass
class ExternalLLMAdapter(LLMProvider): pass
