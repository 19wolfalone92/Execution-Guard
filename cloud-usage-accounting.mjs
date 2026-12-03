// AGW13 transactional resource accounting. No external API or hosted migration
// is authorized by this module. The only writer is the ledger transaction.
// Explicit migration is required for a pre-existing, nonempty ledger.
export const RESOURCE_COLUMNS=Object.freeze(['wall_ms','cpu_ms','memory_mib','disk_mib','processes','slots','result_bytes','artifact_bytes','github_requests','d1_reads','d1_writes','kv_operations','cron_invocations','cost_microusd']);
export const ACTIVE_COLUMNS=Object.freeze(['memory_mib','disk_mib','processes','slots']);
const C=RESOURCE_COLUMNS,A=ACTIVE_COLUMNS,ready='@eg-usage-v1',day='86400000';
const sql=(db,s)=>db.prepare(s).bind();
const columns=C.join(',');
const zero=C.map(()=>0).join(',');
const max=9007199254740991;
const types=C.map(k=>"json_type(NEW.resources_json,'$."+k+"') IS NOT 'integer' OR json_extract(NEW.resources_json,'$."+k+"')<0 OR json_extract(NEW.resources_json,'$."+k+"')>1000000000000").join(' OR ');
const schema="CREATE TABLE IF NOT EXISTS eg_cloud_usage(scope TEXT PRIMARY KEY,"+C.map(k=>k+" INTEGER NOT NULL DEFAULT 0 CHECK(typeof("+k+")='integer' AND "+k+">=0 AND "+k+"<="+max+")").join(',')+")";
const hasReady="EXISTS(SELECT 1 FROM eg_cloud_usage WHERE scope='"+ready+"')";
// Reject invalid pre-migration history rather than let SUM ignore missing fields.
const invalidHistory="EXISTS(SELECT 1 FROM eg_cloud_attempt a WHERE CASE WHEN json_valid(a.resources_json) THEN ("+types.replaceAll('NEW.','a.')+") ELSE 1 END)";
const scopeExpr=(kind,row)=>kind===0?"'system'":kind===1?row+".owner||'/'||"+row+".project":kind===2?"'daily:'||("+row+".deadline/"+day+"*"+day+")||':system'":"'daily:'||("+row+".deadline/"+day+"*"+day+")||':'||"+row+".owner||'/'||"+row+".project";
const contribution=(k,kind,row)=>A.includes(k)?kind>=2?'0':"CASE WHEN "+row+".slot_released=0 THEN json_extract("+row+".resources_json,'$."+k+"') ELSE 0 END":"json_extract("+row+".resources_json,'$."+k+"')";
const inc=C.map(k=>k+"=eg_cloud_usage."+k+"+excluded."+k).join(',');
const insertTrigger=[0,1,2,3].map(kind=>"INSERT INTO eg_cloud_usage(scope,"+columns+") VALUES("+scopeExpr(kind,'NEW')+","+C.map(k=>contribution(k,kind,'NEW')).join(',')+") ON CONFLICT(scope) DO UPDATE SET "+inc+";").join(' ');
const subtract=A.map(k=>k+"="+k+"-json_extract(OLD.resources_json,'$."+k+"')").join(',');
const checkRelease=[0,1].map(kind=>"SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM eg_cloud_usage WHERE scope="+scopeExpr(kind,'OLD')+") THEN RAISE(ABORT,'usage_missing') END; UPDATE eg_cloud_usage SET "+subtract+" WHERE scope="+scopeExpr(kind,'OLD')+";").join(' ');
const fixtures=[0,1,2,3].map(kind=>"SELECT "+scopeExpr(kind,'a')+" AS scope,"+C.map(k=>contribution(k,kind,'a')+" AS "+k).join(',')+" FROM eg_cloud_attempt a").join(' UNION ALL ');
const sums=C.map(k=>"SUM("+k+") AS "+k).join(',');
const reference="WITH contributions AS ("+fixtures+"), totals AS (SELECT scope,"+sums+" FROM contributions GROUP BY scope) ";
export const USAGE_DDL=Object.freeze([
 schema,
 "CREATE TRIGGER IF NOT EXISTS eg_cloud_usage_validate BEFORE INSERT ON eg_cloud_attempt BEGIN SELECT CASE WHEN NOT json_valid(NEW.resources_json) OR "+types+" THEN RAISE(ABORT,'usage_invalid_resources') END; END",
 "CREATE TRIGGER IF NOT EXISTS eg_cloud_usage_immutable BEFORE UPDATE ON eg_cloud_attempt WHEN NEW.owner IS NOT OLD.owner OR NEW.project IS NOT OLD.project OR NEW.attempt_id IS NOT OLD.attempt_id OR NEW.logical_id IS NOT OLD.logical_id OR NEW.generation IS NOT OLD.generation OR NEW.authorization_revision IS NOT OLD.authorization_revision OR NEW.fence IS NOT OLD.fence OR NEW.permit_json IS NOT OLD.permit_json OR NEW.resources_json IS NOT OLD.resources_json OR NEW.deadline IS NOT OLD.deadline OR NEW.slot_released<OLD.slot_released BEGIN SELECT RAISE(ABORT,'usage_immutable_history'); END",
 "CREATE TRIGGER IF NOT EXISTS eg_cloud_usage_no_delete BEFORE DELETE ON eg_cloud_attempt BEGIN SELECT RAISE(ABORT,'usage_history_delete_denied'); END",
 "CREATE TRIGGER IF NOT EXISTS eg_cloud_usage_insert AFTER INSERT ON eg_cloud_attempt WHEN "+hasReady+" BEGIN "+insertTrigger+" END",
 "CREATE TRIGGER IF NOT EXISTS eg_cloud_usage_release AFTER UPDATE OF slot_released ON eg_cloud_attempt WHEN OLD.slot_released=0 AND NEW.slot_released=1 AND "+hasReady+" BEGIN "+checkRelease+" END",
 ]);
export async function initializeCloudAccounting(db){
 for(const s of USAGE_DDL)await sql(db,s).run();
 // No unbounded scan or migration on the normal initialization path.
 await sql(db,"INSERT INTO eg_cloud_usage(scope,"+columns+") SELECT '"+ready+"',"+zero+" WHERE NOT EXISTS(SELECT 1 FROM eg_cloud_attempt LIMIT 1) AND NOT EXISTS(SELECT 1 FROM eg_cloud_usage LIMIT 1) ON CONFLICT DO NOTHING").run();
 return !!await sql(db,"SELECT scope FROM eg_cloud_usage WHERE scope='"+ready+"'").first();
}
// Only an authenticated maintenance caller with independently confirmed budget,
// backup and exclusive writer may invoke this. One SQLite statement snapshots
// the whole ledger and publishes the ready marker atomically. No auto retry.
export async function migrateCloudAccounting(db){
 const s=reference.replace('WITH contributions AS (','WITH empty AS MATERIALIZED(SELECT NOT EXISTS(SELECT 1 FROM eg_cloud_usage LIMIT 1) AND NOT '+invalidHistory+' AS allowed), contributions AS (')+
 "INSERT INTO eg_cloud_usage(scope,"+columns+") SELECT scope,"+columns+" FROM totals CROSS JOIN empty WHERE allowed=1 UNION ALL SELECT '"+ready+"',"+zero+" FROM empty WHERE allowed=1 RETURNING scope";
 // Returning all scopes is bounded by the existing DB, not a public endpoint.
 // Only run this in the maintenance window. Use .run to avoid returning data.
 await sql(db,s.replace(' RETURNING scope','')).run();
 return verifyCloudAccounting(db);
}
export async function verifyCloudAccounting(db){
 // Independent full-scan oracle. It is intentionally not called per admission.
 const s=reference+"SELECT CASE WHEN "+hasReady+" AND NOT "+invalidHistory+" AND NOT EXISTS(SELECT scope,"+columns+" FROM totals EXCEPT SELECT scope,"+columns+" FROM eg_cloud_usage WHERE scope<>'"+ready+"') AND NOT EXISTS(SELECT scope,"+columns+" FROM eg_cloud_usage WHERE scope<>'"+ready+"' EXCEPT SELECT scope,"+columns+" FROM totals) THEN 1 ELSE 0 END AS ok";
 return (await sql(db,s).first())?.ok===1;
}
const json=(alias)=>"json_object("+C.map(k=>"'"+k+"',COALESCE("+alias+"."+k+",0)").join(',')+")";
export const USAGE_READY_SQL=hasReady;
export const USAGE_TOTALS_SQL="SELECT "+json('sa')+" AS system_all,"+json('pa')+" AS project_all,"+json('sd')+" AS system_day,"+json('pd')+" AS project_day FROM q LEFT JOIN eg_cloud_usage sa ON sa.scope='system' LEFT JOIN eg_cloud_usage pa ON pa.scope=q.project_scope LEFT JOIN eg_cloud_usage sd ON sd.scope=q.day_system LEFT JOIN eg_cloud_usage pd ON pd.scope=q.day_project";
export const USAGE_SCOPE_SQL="CASE WHEN b.scope='system' OR (b.scope=q.day_system AND req.key IN ('"+A.join("','")+"')) THEN t.system_all WHEN b.scope=q.project_scope OR (b.scope=q.day_project AND req.key IN ('"+A.join("','")+"')) THEN t.project_all WHEN b.scope=q.day_system THEN t.system_day ELSE t.project_day END";
