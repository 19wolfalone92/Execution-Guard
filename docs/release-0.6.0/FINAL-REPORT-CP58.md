Historical CP58 baseline; superseded by CP59 current report.

# Execution Guard Pro0.6.0 — CP58 operational qualification

**PRODUCTION RELEASED — QUALIFICATION PARTIAL. NO GO for full operational acceptance and public GitHub Release.**

Baseline is independently read main checkpoint57 / Codex13. No newer checkpoint was found at the start. Merge, production deployment and migrations were not repeated. FEATURE FREEZE and FAIL CLOSED remain active.

## Verified production state

|Object|State|
|---|---|
|Production|0.6.0,100% traffic|
|Main SHA|`750471047faae58a8874de7915d7bc11819165de`|
|Candidate/source equivalence|c248e177…; identical tree ac3e3487b7a49bcae06e15e91a03965777a63917|
|Worker Version ID|`d22e328d-1dea-41e2-ae6b-bb1f9f671ece`|
|Deployment ID|`db1cdae7-dd75-41a8-900b-37bc909a6f6b`|
|PR5|Already MERGED; no new merge|
|Current Codex catalog|**26 registered /26 real positive calls checked**|
|Original production DAG|3d6ba142-f7ea-4784-8c6c-ea5b399154c9, SUCCEEDED,7/7 verified again through newly available MCP execution_finalize|
|New cross-chat fixture DAG|ecc5cbc2-21b4-4be4-8ec4-9296c4036842, intentionally PAUSED after4 successful first-attempt steps;3 preserved for second-session continuation|
|Control DAG|ae79a871-3e84-4a59-a63b-8191ab434f1c: expected SHA mismatch FAILED once, retry queued, then CANCELLED before a second execution|
|Live bounded autonomous task|ae4d2718-05dd-40c8-a534-c2183e8984c0, SHA verified via Cron on first attempt; same key deduplicates|
|Current matrix|17 PASS /5 PARTIAL /1 BLOCKED /0 UNVERIFIED|
|Fully closed since57|**One criterion: O**|

## MCP discovery, registration and actual execution

All26 tools are now exposed in the previously existing Codex conversation and were invoked with valid arguments. [Per-tool results](MCP-INVENTORY.md) include all26 names and checked outcomes. Project Memory create/get/update/history/resume, workflow start/pause/resume/retry/cancel/dependencies, evidence, audit and finalization were real authenticated production calls in the dedicated logical test project `eg-qualification-cp58-20261201`.

Additional negative checks rejected stale project revisions and conflicting task/workflow idempotency payloads. Two simultaneous checkpoint writes with expected revision1 produced exactly one revision2 and one conflict. Memory revisions1/2/3 preserve the original goal, rules, main SHA and history. No arbitrary commands or new executor capability were added.

For github_commit_status, `pending/0` is the correct read result independently returned by the GitHub legacy combined-status API. It is not treated as CI success. GitHub Actions status was checked separately through github_workflow_status and the real qualification DAG.

Source JSON Schemas for26 tools pass standard JSON Schema validation; names are unique. All26 registered top-level property sets and required parameter names match the exact production source. [Source reference](MCP-SOURCE-REFERENCE.json) and [registered Codex declarations](CODEX-REGISTERED-CONTRACTS.json) are explicitly distinguished. The TypeScript declarations do not expose every regex/range, and the source reference is **not** an authenticated wire tools/list capture.

The observed six-tool issue was at the client catalog boundary: the same app, endpoint, OAuth connection, package1.0.0 and PluginRelease_e527bf58630881919c67d506d09fd604 now expose and execute26 without a Worker deployment or app recreation. An internal OpenAI cache/publication mechanism and a numerical subscription limit were not established.

**Raw authenticated initialize/tools/list remains UNVERIFIED.** The current integration exposes named tool methods, not raw protocol or OAuth lifecycle controls. No bearer token was extracted to work around that boundary. Existing Codex registration/execution is PASS; ordinary ChatGPT new/old conversations, a new Codex conversation and post-reauthorization availability remain unobserved. ChatGPT Work execution was not available. Execution Guard GitHub reports heavy_executor NOT_CONNECTED; Codex and GitHub Actions supplied the authorized engineering execution. Sites and Execution Bridge were not repurposed as an authorization bypass.

## Independent evidence provenance

[Workflow46525534098](https://github.com/19wolfalone92/Execution-Guard/actions/runs/46525534098), job142225418042, qualifier SHA9578636ac21342a743b8f387183a14e6584f3019. Artifact15428898645: SHA256 `de598242ab6a28c5de7e89e3a97579e80ae78eeba0074943d59779289edbf2eb`.

A separate GitHub Actions job used the existing read-only Cloudflare API credential to verify the live Worker version/tag/main SHA, deployment/traffic, D1/KV resource bindings, actual project history/rules, persisted completed-step hashes, retry/cancel audit events, one workflow per idempotency key and checkpoint revision2. The original seven-step production workflow was independently finalized with7/7 verified results. The downloaded original artifact digest and ZIP integrity matched.

[Independent readback](CP58-INDEPENDENT-READBACK.json) corroborates stored effects of actual MCP calls. It is **not** a signed OAuth/MCP transport transcript or proof that an arbitrary self-generated JSON is authentic. The [client observations](CP58-CLIENT-OBSERVATIONS.json) are labelled as observed connector responses. The read-only adapter sends real SELECTs to D1; existing-schema CREATE IF NOT EXISTS helper calls are suppressed, so no DDL qualification is inferred and no migration is performed.

## Production OAuth lifecycle — PARTIAL

|Check|Production live status|
|---|---|
|Working authenticated owner grant|PASS|
|Owner identity and eg:read/eg:write|PASS|
|Fresh initial authorization / PKCE / state|UNVERIFIED|
|Actual access expiration|UNVERIFIED|
|Refresh and rotation|UNVERIFIED|
|Separate reauthorization and isolated revocation|UNVERIFIED|
|Expired/revoked credential rejection and real replay|UNVERIFIED|
|Data persistence after fresh reconnect|UNVERIFIED|

The earlier live Preview receipt b14f54b8… remains historical evidence of its own SHA/version and environment. It was not transferred to production lifecycle PASS. Active owner authorization was not revoked. No token, password or secret value is present in reports or checkpoints. A supported isolated test grant/client is needed to exercise lifecycle without breaking the working connection; the26 named tool APIs do not provide that control.

## Owner isolation — BLOCKED

No second independently authorized real account/session was supplied. The production authorizer verifies the single configured GitHub owner and privateFetch rejects every other principal before MCP methods. This boundary was not weakened to obtain a test result.

A real participant must authorize independently in an approved isolated test contour. A live non-owner denial could verify the owner-only boundary, but is not equivalent to two authenticated owners exercising Projects/Tasks/Workflows/Memory/History/Evidence/Scheduler/Recovery isolation. Synthetic identities in existing isolated tests do not close N. No credentials should be sent through chat.

## Cross-chat continuity and recovery

The new project saves the original goal, restrictions, decisions, idempotency key and workflow reference. Four completed first-attempt steps and their hashes are persisted. The remaining collect/verify/save steps are PAUSED, not lost or automatically repeated. The separate ordinary ChatGPT session was asked to project_resume, recover history/rules, resume this same DAG and save `eg-qualification-cp58-chat2`. No such receipt has arrived. It was not simulated by a second call in this Codex session.

The previous ordinary ChatGPT→Codex checkpoint/task continuation remains PASS within its bounded scope. Full Project Memory/DAG cross-chat continuation is PARTIAL until the independent session acts. Next operation: resume existing ecc5cbc2… from another supported chat, not workflow_create or task resubmission.

|Recovery dimension|Evidence and scope|
|---|---|
|Bounded server work without client advancement|Real Cron SHA task succeeded first attempt while no client scheduler tick was used; replay key deduplicates|
|Retry/cancel and expected failure|Real production control DAG failed once, retried within budget, cancelled at attempts1|
|Concurrent checkpoint modification|One accepted write/one conflict; independently corroborated stored revision2|
|Lease expiry, stale executor,429/503,timeout/backoff,dependency failure|Existing14/14 isolated remote Preview engine cases retain applicability; synthetic identity and injected upstream responses explicitly scoped|
|Forced current ChatGPT/Codex limit exhaustion, WebSocket loss, live MCP service outage|Not induced or observed as new fault tests; no simulated response is presented as an actual platform outage|

Server autonomy remains limited to implemented bounded health/SHA/public GitHub operations and the fixed qualification pipeline. It is not autonomous arbitrary ChatGPT task execution.

## Preserved source, backup and rollback evidence

The verified production source archive remains SHA256 `43c79c5e45ae0b862d0dcbeaf70e3424c0c8ca7959ad62bfe82d2dc575969bcd`,56 files, UTC timestamps. Production main/runtime files were unchanged. Historical171 engineering tests and581 workerd checks were not repeated. New verification concerned newly available live methods and their source/registered contracts.

The retained eight-table backup/remote restore [workflow46521305414](https://github.com/19wolfalone92/Execution-Guard/actions/runs/46521305414) remains valid for its documented snapshot:85 rows/852 values, source snapshot `7e9e79e7a3eb1449aed6b6f5163c298cce6a1bbb2cf491d58529c17ce09bab1e`, SQL SHA256 `8999f6c67448228fa853032afcae5f6abb65390b4d1654ec3769cbfc06cb8682`, restore `a8664ce5-d87d-4520-8706-6d3c167831a2`. It does not automatically include subsequent CP58 test writes. No costly backup was repeated while other mandatory release gates remain open. A future release needs fresh snapshot verification and a free restore slot; all10 free D1 slots are occupied and existing copies must be preserved.

No existing D1/R2 resource or backup was deleted, no new paid resource or credential was created, and no deployment/merge/migration was repeated in CP58. Universal REAL remains UNQUALIFIED; FAIL CLOSED is unchanged. No critical runtime defect or reason for rollback was found. Previous Worker5e92da5d… and deployment7f54edfb… remain the documented rollback targets; Worker rollback does not roll back D1.

## Decision and external blockers

[Full comparative23-criterion matrix](ACCEPTANCE.md): O closes PARTIAL→PASS; J/W improve BLOCKED→PARTIAL; N is BLOCKED awaiting an independently authorized real participant. H/I/J/N/V/W prevent full acceptance. The historical pre-cutover22/22 preflight does not close these current obligations.

**NO GO for full operational acceptance and public GitHub Release.** Keep healthy production0.6.0,100% traffic and FEATURE FREEZE. Remaining external requirements are a supported raw authenticated discovery capture/isolated OAuth test grant, an independently authorized real account test and an actual separate chat continuation. The cloud network policy still excludes chatgpt.com; it was not bypassed. The ordinary-chat and second-account questions remain pending. Do not recreate the app, reduce authorization or claim FULL PASS to bypass these gaps.

## Durable final checkpoints

Main `execution-guard-0-6-0`: **revision58**. Codex `execution-guard-0-6-0-codex`: **revision14**. Both stored with optimistic locking and independently read back through MCP; value strings matched exactly. Main58 points to Codex14. [Readback metadata](checkpoint-readback.json). New source/main/runtime deployment was not performed.
