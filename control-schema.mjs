// Explicit maintenance only. Never invoked by normal requests. Version
// marker is published only after exact comparison, not learned from live SQL.
import {inspectSchema} from './schema-identity.mjs';
import {WRITER_DDL} from './writer-witness.mjs';
import {FENCED_DDL,initializeFencedCheckpoint} from './fenced-checkpoint.mjs';
import {LEDGER_DDL,initializeCloudLedger} from './cloud-dispatch-ledger.mjs';
import {USAGE_DDL,verifyCloudAccounting} from './cloud-usage-accounting.mjs';
import {GIT_DDL,initializeGitIntent} from './git-intent.mjs';
export const TICK_DDL="CREATE TABLE IF NOT EXISTS eg_pilot_tick(attempt_id TEXT PRIMARY KEY, ticks INTEGER NOT NULL DEFAULT 0,next_poll INTEGER NOT NULL DEFAULT 0,protective_ticks INTEGER NOT NULL DEFAULT 0)";
export const OBSERVATION_DDL=Object.freeze([
 "CREATE TABLE IF NOT EXISTS eg_pilot_observation(attempt_id TEXT PRIMARY KEY, evidence TEXT NOT NULL, digest TEXT NOT NULL CHECK(length(digest)=64))",
 "CREATE TRIGGER IF NOT EXISTS eg_pilot_observation_immutable BEFORE UPDATE ON eg_pilot_observation BEGIN SELECT RAISE(ABORT,'immutable_observation'); END",
 "CREATE TRIGGER IF NOT EXISTS eg_pilot_observation_no_delete BEFORE DELETE ON eg_pilot_observation BEGIN SELECT RAISE(ABORT,'immutable_observation'); END"
]);
const MARKER="CREATE TABLE IF NOT EXISTS eg_control_schema(id INTEGER PRIMARY KEY CHECK(id=1),version INTEGER NOT NULL CHECK(version=1),fingerprint TEXT NOT NULL CHECK(length(fingerprint)=64))";
export const CONTROL_DDL=Object.freeze([...WRITER_DDL,...FENCED_DDL,...LEDGER_DDL,...USAGE_DDL,...GIT_DDL,TICK_DDL,...OBSERVATION_DDL,MARKER]);
const scope={prefixes:['eg_writer_','eg_fenced_','eg_cloud_','eg_pilot_','eg_git_','eg_control_']};
export async function verifyControlSchema(db){
 const r=await inspectSchema(db,CONTROL_DDL,scope);
 if(!r.ok)return r;
 const marker=await db.prepare('SELECT version,fingerprint FROM eg_control_schema WHERE id=1').bind().first();
 return {...r,ok:marker?.version===1&&marker.fingerprint===r.expected_sha256,version:marker?.version??null};
}
export async function initializeControlSchema(db){
 const before=await inspectSchema(db,CONTROL_DDL,{...scope,partial:true});
 if(!before.ok)return before;
 // Existing partial compatible initialization may resume only when an
 // explicit maintenance caller has verified isolation, backup and exclusivity.
 if(!await initializeFencedCheckpoint(db))return {ok:false,reason:'fenced_schema'};
 if(!await initializeCloudLedger(db))return {ok:false,reason:'accounting_migration_required'};
 await initializeGitIntent(db);
 for(const sql of [TICK_DDL,...OBSERVATION_DDL,MARKER])await db.prepare(sql).bind().run();
 const r=await inspectSchema(db,CONTROL_DDL,scope);
 if(!r.ok||!await verifyCloudAccounting(db))return {ok:false,reason:'schema_or_accounting_mismatch',...r,ok:false};
 await db.prepare('INSERT INTO eg_control_schema(id,version,fingerprint) VALUES(1,1,?) ON CONFLICT DO NOTHING').bind(r.expected_sha256).run();
 return verifyControlSchema(db);
}
