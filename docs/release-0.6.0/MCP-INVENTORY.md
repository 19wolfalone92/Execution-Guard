# MCP inventory and execution qualification

Endpoint unchanged: `https://execution-guard.19wolf-alone92.workers.dev/mcp-private`.
Production0.6.0, Worker Version`d22e328d-1dea-41e2-ae6b-bb1f9f671ece`.

The26-name inventory comes from the exact source and independently verified live Preview receipt `eg-qualification-browser-b14f54b8-facf-411c-94d2-16d3a4ba06ec-p`. Authenticated production `initialize`/`tools/list` has not been captured. This file does not claim26 production positive calls.

|Tool|Live Preview positive and schema|Production positive through Codex connector|Production unauthenticated call|Exposed in this Codex session|
|---|---|---|---|---|
|task_submit|PASS|PASS|401 / PASS|YES|
|task_status|PASS|PASS|401 / PASS|YES|
|task_cancel|PASS|PASS|401 / PASS|YES|
|whoami|PASS|PASS|401 / PASS|YES|
|checkpoint_get|PASS|PASS|401 / PASS|YES|
|checkpoint_put|PASS|PASS|401 / PASS|YES|
|project_create|PASS|UNVERIFIED|401 / PASS|NO|
|project_get|PASS|UNVERIFIED|401 / PASS|NO|
|project_update|PASS|UNVERIFIED|401 / PASS|NO|
|project_history|PASS|UNVERIFIED|401 / PASS|NO|
|project_resume|PASS|UNVERIFIED|401 / PASS|NO|
|workflow_create|PASS|UNVERIFIED|401 / PASS|NO|
|workflow_start|PASS|UNVERIFIED|401 / PASS|NO|
|workflow_status|PASS|UNVERIFIED|401 / PASS|NO|
|workflow_pause|PASS|UNVERIFIED|401 / PASS|NO|
|workflow_resume|PASS|UNVERIFIED|401 / PASS|NO|
|workflow_cancel|PASS|UNVERIFIED|401 / PASS|NO|
|workflow_retry|PASS|UNVERIFIED|401 / PASS|NO|
|workflow_dependencies_get|PASS|UNVERIFIED|401 / PASS|NO|
|task_evidence_get|PASS|UNVERIFIED|401 / PASS|NO|
|github_repository_status|PASS|UNVERIFIED|401 / PASS|NO|
|github_commit_status|PASS|UNVERIFIED|401 / PASS|NO|
|github_workflow_status|PASS|UNVERIFIED|401 / PASS|NO|
|execution_audit|PASS|UNVERIFIED|401 / PASS|NO|
|execution_finalize|PASS|UNVERIFIED|401 / PASS|NO|
|system_health|PASS|UNVERIFIED|401 / PASS|NO|

Production negative evidence: [Actions46362716880](https://github.com/19wolfalone92/Execution-Guard/actions/runs/46362716880). Real Codex calls verified owner/read-write scopes, queued Cron task execution, SHA256, cancellation, task deduplication, concurrent idempotency, checkpoint readback and concurrent CAS. Invalid project was rejected by connector schema; it is not counted as a server-side malformed-argument test for all26 tools.

|Environment|Registration/availability|Execution|
|---|---|---|
|Preview MCP server|26 definitions verified with live owner OAuth|26/26 PASS in receipt|
|Production MCP server|Same qualified runtime tree; authenticated live catalog UNVERIFIED|6/6 real connector calls; other20 UNVERIFIED;26 unauthorized requests rejected|
|Existing ChatGPT app registration|Update tools pending; app and OAuth retained|Full26 UNVERIFIED|
|This Codex session|6 exposed tools|6/6 PASS|
|Ordinary ChatGPT|UNVERIFIED after release|UNVERIFIED|
|ChatGPT Work|Unavailable for this acceptance|UNVERIFIED|

Owner action: ChatGPT settings → apps → existing **Execution Guard pro** → **Update tools**, retaining endpoint and OAuth. The cloud browser cannot access chatgpt.com (`Domain forbidden`); no restriction was bypassed. After the update, verify actual catalog and every positive call in a supported session. Do not infer client execution from server declaration.

Возобновлённая проверка: существующее приложение остаётся1.0.0, текущий release `PluginRelease_e527bf58630881919c67d506d09fd604`; API tools refresh не найден. В ordinary ChatGPT (checkpoint56) и текущем Codex —6 инструментов. Update tools запрошен у владельца; результат обновления пока не получен.
