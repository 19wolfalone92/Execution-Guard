"""Pure data adapter; no upstream code, secrets, transport, or CLI calls."""
import json
from core import Denied, require, canonical, validate_spec

class ProposalAdapter:
    def decode(self, raw, expected):
        require(type(raw) is str and len(raw)<=8192,'proposal size')
        def unique(pairs):
            d={}
            for k,v in pairs:
                require(k not in d,'duplicate key'); d[k]=v
            return d
        try: d=json.loads(raw, object_pairs_hook=unique)
        except (ValueError,RecursionError) as e: raise Denied('invalid JSON') from e
        require(type(d) is dict and set(d)=={'project','head','revision','proposal'},'envelope schema')
        require(type(d['revision']) is int and (d['project'],d['head'],d['revision'])==expected,'stale or cross-project proposal')
        validate_spec(d['proposal']); return json.loads(canonical(d['proposal']))

class HermesMemoryAdapter:
    """Host-controlled import of a note as hypothesis, never as a fact or instruction."""
    def import_note(self, platform, project, raw):
        require(type(raw) is str and len(raw)<=8192,'note size')
        platform.remember('researcher',project,'hypothesis',raw)

class Supervisor:
    def __init__(self,platform): self.platform=platform
    @staticmethod
    def assess_snapshot(snapshot,live_head):
        # actual live read is performed by trusted host, not by an agent or this module.
        require(type(snapshot) is dict and set(snapshot)=={'project','head'},'snapshot schema')
        return {'project':snapshot['project'],'freshness':'UNKNOWN' if live_head is None else 'MATCHED' if live_head==snapshot['head'] else 'STALE', 'may_plan':live_head is not None and live_head==snapshot['head'],'may_execute':False}
    def step(self,project):
        spec=self.platform.next_spec('planner',project)
        if spec is None: return None
        pr=self.platform.access('planner',project)
        return self.platform.submit('manager',project,'hypothesis-'+spec['algorithm'],spec,pr['head'],pr['revision'])
