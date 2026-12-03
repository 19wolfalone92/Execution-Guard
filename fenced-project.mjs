// AGW15 protected project-record projection. The original eg_projects and
// history tables stay authoritative for legacy reads. Protected writes require
// the same writer-witness CAS and receipt as checkpoint commits.
import {validateRecord} from './orchestrator.mjs';
const marker='eg_project_record_v1',prefix='EG_PROJECT_RECORD_V1:';
// Exact byte-prefix discriminator, not an ambiguous user JSON key.
const scoped=x=>"("+x+".project GLOB 'eg-fenced-*' OR "+x+".project='execution-guard-admin-gateway')";
const body=w=>"substr("+w+".last_payload,"+(prefix.length+1)+")";
const encoded=w=>"CASE WHEN substr("+w+".last_payload,1,"+prefix.length+")='"+prefix+"' AND json_valid("+body(w)+") THEN json_extract("+body(w)+",'$.kind')='"+marker+"' ELSE 0 END";
const expected=w=>"json_extract("+body(w)+",'$.expected_project_revision')";
const record=w=>"json_extract("+body(w)+",'$.record_json')";
const grant=(n,previous)=>"EXISTS(SELECT 1 FROM eg_writer_lease w WHERE w.owner="+n+".owner AND w.project="+n+".project AND w.event='commit' AND w.revoked=1 AND "+encoded('w')+" AND "+expected('w')+"="+previous+" AND "+record('w')+"="+n+".value)";
const hasRecord="EXISTS(SELECT 1 FROM eg_projects p WHERE p.owner=NEW.owner AND p.project=NEW.project)";
const oldRevision=expected('NEW');
const rowValue=record('NEW');
const stamp="strftime('%Y-%m-%dT%H:%M:%fZ','now')";
export const PROJECT_FENCE_DDL=Object.freeze([
 "CREATE TABLE IF NOT EXISTS eg_projects (owner TEXT NOT NULL, project TEXT NOT NULL, revision INTEGER NOT NULL CHECK(revision > 0), value TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, PRIMARY KEY(owner,project))",
 "CREATE TABLE IF NOT EXISTS eg_project_history (owner TEXT NOT NULL, project TEXT NOT NULL, revision INTEGER NOT NULL, value TEXT NOT NULL, updated_at TEXT NOT NULL, PRIMARY KEY(owner,project,revision))",
 "CREATE TRIGGER IF NOT EXISTS eg_fenced_project_insert_guard BEFORE INSERT ON eg_projects WHEN "+scoped('NEW')+" AND (NEW.revision<>1 OR "+hasRecord+" OR NOT "+grant('NEW','0')+") BEGIN SELECT RAISE(ABORT,'project_fencing_required'); END",
 "CREATE TRIGGER IF NOT EXISTS eg_fenced_project_update_guard BEFORE UPDATE ON eg_projects WHEN ("+scoped('OLD')+" OR "+scoped('NEW')+") AND (NEW.owner IS NOT OLD.owner OR NEW.project IS NOT OLD.project OR NEW.created_at IS NOT OLD.created_at OR NEW.revision<>OLD.revision+1 OR NOT "+grant('NEW','OLD.revision')+") BEGIN SELECT RAISE(ABORT,'project_fencing_required'); END",
 "CREATE TRIGGER IF NOT EXISTS eg_fenced_project_delete_guard BEFORE DELETE ON eg_projects WHEN "+scoped('OLD')+" BEGIN SELECT RAISE(ABORT,'project_fencing_required'); END",
 "CREATE TRIGGER IF NOT EXISTS eg_fenced_project_history_insert_guard BEFORE INSERT ON eg_project_history WHEN "+scoped('NEW')+" AND (NEW.revision<1 OR EXISTS(SELECT 1 FROM eg_project_history p WHERE p.owner=NEW.owner AND p.project=NEW.project AND p.revision=NEW.revision) OR NOT "+grant('NEW','NEW.revision-1')+") BEGIN SELECT RAISE(ABORT,'project_history_fencing_required'); END",
 "CREATE TRIGGER IF NOT EXISTS eg_fenced_project_history_update_guard BEFORE UPDATE ON eg_project_history WHEN "+scoped('OLD')+" OR "+scoped('NEW')+" BEGIN SELECT RAISE(ABORT,'project_history_immutable'); END",
 "CREATE TRIGGER IF NOT EXISTS eg_fenced_project_history_delete_guard BEFORE DELETE ON eg_project_history WHEN "+scoped('OLD')+" BEGIN SELECT RAISE(ABORT,'project_history_immutable'); END",
 "CREATE TRIGGER IF NOT EXISTS eg_fenced_project_projection AFTER UPDATE ON eg_writer_lease WHEN NEW.event='commit' AND NEW.last_delivery IS NOT OLD.last_delivery AND "+scoped('NEW')+" AND "+encoded('NEW')+" BEGIN SELECT CASE WHEN NOT (("+oldRevision+"=0 AND NOT "+hasRecord+") OR ("+oldRevision+">0 AND EXISTS(SELECT 1 FROM eg_projects p WHERE p.owner=NEW.owner AND p.project=NEW.project AND p.revision="+oldRevision+"))) THEN RAISE(ABORT,'project_revision_conflict') END; INSERT INTO eg_projects(owner,project,revision,value,created_at,updated_at) SELECT NEW.owner,NEW.project,1,"+rowValue+","+stamp+","+stamp+" WHERE "+oldRevision+"=0; UPDATE eg_projects SET revision=revision+1,value="+rowValue+",updated_at="+stamp+" WHERE owner=NEW.owner AND project=NEW.project AND revision="+oldRevision+" AND "+oldRevision+">0; INSERT INTO eg_project_history(owner,project,revision,value,updated_at) SELECT owner,project,revision,value,updated_at FROM eg_projects WHERE owner=NEW.owner AND project=NEW.project AND revision="+oldRevision+"+1 AND value="+rowValue+"; SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM eg_project_history p WHERE p.owner=NEW.owner AND p.project=NEW.project AND p.revision="+oldRevision+"+1 AND p.value="+rowValue+") THEN RAISE(ABORT,'project_projection_conflict') END; END"
]);
export function reservedProjectMutation(value){
 if(typeof value!=='string')return false;
 if(value.startsWith(prefix))return true;
 try{const x=JSON.parse(value);return x?.kind===marker;}catch{return false;}
}
export function encodeProjectMutation(a){
 if(!Number.isSafeInteger(a.expected_project_revision)||a.expected_project_revision<0||a.expected_project_revision>2147483646)return null;
 const r=a.record, value=validateRecord(r);
 if(value===null)return null;
 // Fixed repository scope; project metadata is not authority for another repo.
 if(r.repository&&(r.repository.owner!=='19wolfalone92'||r.repository.repo!=='Execution-Guard'))return null;
 if(r.branch!==undefined&&r.branch!=='feature/administrative-gateway-agw1-20261202')return null;
 if(r.commit!==undefined&&r.commit!==a.expected_head)return null;
 const payload=prefix+JSON.stringify({kind:marker,expected_project_revision:a.expected_project_revision,record_json:value});
 return Buffer.byteLength(payload)<=4096?payload:null;
}
