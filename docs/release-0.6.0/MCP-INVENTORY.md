# MCP inventory — CP60 current qualification

Existing app `asdk_app_6b06b104ebcc8191b6ce27689d76a701`, same endpoint and OAuth, package1.0.0 and PluginRelease_e527bf58630881919c67d506d09fd604. Production main75047104…, Worker d22e328d…, traffic100%. CP58 per-tool positive results below remain applicable; they were not repeated.

**26 tools registered in this existing Codex session;26 real positive calls checked.** This does not claim a captured authenticated tools/list response or ordinary ChatGPT/Work availability.

|Tool|Current Codex available|Real production call|Checked result|
|---|---|---|---|
|task_submit|YES|PASS|Created bounded diagnostic task; later SHA task completed via Cron|
|task_status|YES|PASS|Returned persisted cancelled task and succeeded SHA result with expected digest|
|task_cancel|YES|PASS|Queued task6209f4c7 cancelled_now=true, attempts0|
|whoami|YES|PASS|authenticated=true, owner_verified=true, scopes eg:read/eg:write|
|checkpoint_get|YES|PASS|Dedicated checkpoint found with saved value/revision|
|checkpoint_put|YES|PASS|Saved revisions1/2; concurrent expected1 produced exactly one save and one conflict|
|project_create|YES|PASS|Dedicated structured project created at revision1|
|project_get|YES|PASS|Goal/rules/main SHA preserved|
|project_update|YES|PASS|Expected revision1 saved2, stale1 rejected|
|project_history|YES|PASS|Revisions1/2/3 retained with FAIL CLOSED rules|
|project_resume|YES|PASS|found=true, resume_ready=true, reconcile_required=true|
|workflow_create|YES|PASS|Seven-step DAG and bounded control created; same key deduplicates; changed definition rejected|
|workflow_start|YES|PASS|CREATED→QUEUED|
|workflow_status|YES|PASS|CP59 same DAG SUCCEEDED7/7; every step attempts1; CP58 control states retained|
|workflow_pause|YES|PASS|Control paused; main paused after4 successful first-attempt steps|
|workflow_resume|YES|PASS|Control PAUSED→QUEUED with audit event|
|workflow_cancel|YES|PASS|Retried control→CANCELLED, attempt count remains1|
|workflow_retry|YES|PASS|Expected failed SHA step attempts1/max2→RETRYING/QUEUED|
|workflow_dependencies_get|YES|PASS|Seven-node graph and dependency edges match persisted definition|
|task_evidence_get|YES|PASS|Existing production save step SUCCEEDED with verified evidence and digest|
|github_repository_status|YES|PASS|Verified repository id1471469300/full_name|
|github_commit_status|YES|PASS|Valid read returned pending/0 statuses, independently matched GitHub API; not CI success evidence|
|github_workflow_status|YES|PASS|Run46521305414 completed/success with correct run id/SHA|
|execution_audit|YES|PASS|Observed project/workflow start/pause/resume/retry/cancel events|
|execution_finalize|YES|PASS|CP58 original production DAG7/7; CP59 cross-chat ecc5cbc2 independently finalized7/7|
|system_health|YES|PASS|online/database online/persistence_probe verified|

## Discovery, registration, availability, execution

|Layer/environment|Result|Limit|
|---|---|---|
|Server raw authenticated initialize/tools/list|UNVERIFIED|Named tool API does not expose raw protocol calls or an isolated OAuth test grant|
|Exact source reference|26 valid JSON Schemas|MCP-SOURCE-REFERENCE.json is explicitly source-only, not a live response|
|Current registered Codex contracts|26, unique, all root property/required sets match source|TypeScript declarations do not expose every regex/range; full wire-schema parity not claimed|
|This previously existing Codex conversation|26 available /26 positive calls|Actual live client results, not just registration|
|Ordinary ChatGPT previously existing conversation|Current state UNVERIFIED|Historical6-tool baseline does not establish state after update|
|Independent ordinary ChatGPT session|26 registered; live memory/history/resume/checkpoint subset PASS|Receipt eg-qualification-cp58-chat2 r1; all26 positive calls in that client and exact new/old age coverage not established|
|New Codex conversation / after reauthorization|UNVERIFIED|No separate live session/grant test observed|
|ChatGPT Work|UNVERIFIED|No Work execution session available in this qualification|

The observed six-tool problem was at the client catalog boundary: server source/Preview already had26, and now the same app/package/Worker exposes and executes26 without deployment or app recreation. An internal OpenAI cache/publication mechanism and a numerical subscription cap were not established.

`github_commit_status` is a successful read of the legacy combined-status endpoint. `pending/0` matches the independent GitHub response; it is not evidence that Actions failed or passed. Actions status was read separately through github_workflow_status and the qualification DAG.

[Independent CF record corroboration](https://github.com/19wolfalone92/Execution-Guard/actions/runs/46525534098), job142225418042, artifact15428898645, digest de598242ab6a28c5de7e89e3a97579e80ae78eeba0074943d59779289edbf2eb. This verifies actual stored effects and result hashes but is not a signed OAuth/MCP transport transcript. Client observation ledger is labelled accordingly.

No duplicate app, broader scopes, token extraction, or authorization relaxation was used. Repeating Update tools is not currently necessary for this Codex session. Remaining actions concern raw authenticated discovery, other supported chat sessions and an isolated fresh OAuth lifecycle test.

## CP59 independent ordinary-chat update

Stored receipt revision1 was independently reread, not inferred from the user prompt alone. It records26 registered tools, scopes eg:read/eg:write, recovered memory3/history1–3 and the single resume of ecc5cbc2. Real D1 audit confirms03:58:53.345Z resume; Cron completed remaining3 steps at04:00 UTC. All7 result digests matched Lab, original4 retained attempts1/timestamps, and isolated logical test project memory is now4. [Independent readback](https://github.com/19wolfalone92/Execution-Guard/actions/runs/46576090656), artifact15451564787. No raw tools/list capture, OAuth token lifecycle or all26 ordinary-chat positive calls is inferred. No app update or re-registration was performed.

## CP60 client/protocol distinction

All original26 per-tool Codex outcomes above are historical actual calls, retained without rerunning. Ordinary ChatGPT currently has confirmed26 registered and a genuine executed subset; user additionally attests CP59 finalize7/7 from that chat. A new exact29-call plan covers26 unique names in one synthetic project; all argument templates validate against source schemas after placeholder substitution. It is an executable handoff, not a received26/26 ordinary-client receipt. Target receipt eg-qualification-cp60-chat2 was not found at observation. See CP60-CHATGPT-INSTRUCTIONS.md and JSON.

Authenticated initialize/capabilities/tools/list remain UNVERIFIED. Public production OAuth metadata200 is not MCP discovery. Inspector loopback400/unapproved client403/DCR absent are actual feasibility evidence. Same existing USER/PRIVATE app, release e527bf58 and endpoint are preserved. Reauthorization must not blindly reuse registered-client tuple: pinned SDK revokes old matching grants by default. Candidate separate CIMD connection depends on supported platform control, not a second app or changed ACL. New Codex/Work session control is not available here.
