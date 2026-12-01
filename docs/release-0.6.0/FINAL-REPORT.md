# Execution Guard Pro0.6.0 — CP60 engineering report

**PARTIAL — PRODUCTION RELEASED, QUALIFICATION PARTIAL. NO GO for full operational acceptance/public GitHub Release.** CP59 baseline main59/Codex15 is retained. Current matrix remains **18 PASS /4 PARTIAL /1 BLOCKED**, with **0 additional fully closed criteria**. H/I/J/N/W stay open. CP60 produced new actual authorization-route evidence, pinned dependency provenance, a concrete safety finding and an exact independent-client test handoff; it did not substitute these for live lifecycle completion.

## New actual results

[Production authorization-route investigation46582323470](https://github.com/19wolfalone92/Execution-Guard/actions/runs/46582323470), job142419674423, qualification SHA `f6da7b81681e4aa8612a9dd304afc5c6df195a32`:

|Probe|Observed result|What it proves|
|---|---|---|
|Existing registered public client info|200, hosted ChatGPT redirect, auth method none|Current registered-client configuration; not token issuance|
|OAuth authorization-server metadata|200, S256, CIMD true, registration_endpoint absent|Actual public OAuth discovery, not authenticated MCP discovery|
|ChatGPT CIMD metadata|200, exactly one hosted callback, no loopback callback|Inspector loopback cannot be assumed registered|
|Registered client with Inspector loopback|400|Actual redirect rejection|
|Unapproved client_id|403|Client allowlist remains enforced|
|Empty registration request /oauth/register|404|No DCR route at that path; no client created|
|Initial guessed /oauth/revoke|404|That guessed route is absent; not proof that revocation is absent|
|KV key METADATA only|One retained own grant key; metadata says registered client/current resource/hosted redirect; zero value reads|Observation of nonsecret key metadata; not proof of token validity or mapping of the active connector to one key|

The metadata advertises **revocation_endpoint=/oauth/token**. A separate incremental probe checked only this previously untested advertised endpoint, without repeating the earlier route/KV probes: [46582655594](https://github.com/19wolfalone92/Execution-Guard/actions/runs/46582655594), job142420789724, SHA `bc9ef6e1c6861f319a738bc52ac847929c864310`.

RFC7009 invalid synthetic token request returned **HTTP200**, as expected for an invalid-token revocation request. No real token/grant was revoked. Authenticated whoami afterwards remained owner_verified=true with eg:read/eg:write. **Actual expiration, refresh, rotation, refresh/code replay and genuine revocation remain UNVERIFIED.** Invalid-token200 must not be relabeled as genuine token revocation or expired-token rejection.

## Exact reason blind reauthorization is unsafe

The production lockfile pins `@cloudflare/workers-oauth-provider`1.3.0. Its registry archive was downloaded through the allowed registry, verified against the committed SHA512 SRI and compared byte-for-byte with installed dependency code. SDK dist SHA256 `2d9d86d20e5de2bd86d061287d2dfd5b5f891b4f0f2687cda0fd7bce6cb91fff`; package archive SHA256 `d182ce38b34b816b5a59e49959e1039ba6b52a252ed6777ac453c94d2ccc28b7`.

In that exact version completeAuthorization defaults to revoking previous grants matching user/client/resource; CIMD matching additionally uses redirect. Current gateway does not override this default. Current retained metadata shows a registered-client grant. Therefore **Connect another account with the same registered client is not an isolated test** and could terminate the working connection. This is a static safety finding from the qualified dependency, not a destructive experiment or a claim that the current grant was already revoked. Later upstream main documentation is not substituted for pinned1.3.0 behavior.

A different **already approved CIMD client_id** `https://chatgpt.com/oauth/client.json`, using its hosted callback, is a candidate for an isolated grant distinct from the existing registered-client tuple. It is usable only if the platform supports adding that separate connection to the same app while preserving the original static connection. The current tool interface does not expose that operation. No global authentication migration, client impersonation, token extraction, new callback allowlist or duplicate app was attempted.

The Inspector's supported local callback is incompatible with current production callback policy; public DCR is not available. Adapting a client_id from ChatGPT and intercepting its hosted callback is not a supported substitute. Administrative OAuth SDK helpers can list/revoke specific grants, but no such admin HTTP/MCP endpoint is exposed by the deployed app. Cloudflare account authorization was used only for deployment identity and safe KV key metadata, not to fabricate an authenticated owner or issue a grant.

## Client integration execution

Current Codex26 actual positive results from CP58 remain applicable unchanged. CP59 independently established ordinary ChatGPT26 registration and genuine memory/DAG/checkpoint continuation; owner additionally reports reading59 and finalize7/7 from that ordinary chat. This is not a fresh all26 positive-call receipt or raw initialize/tools/list capture.

A concrete [ordinary ChatGPT task](CP60-CHATGPT-INSTRUCTIONS.md) and [exact call manifest](CP60-CHATGPT-26-CALLS.json) were published. The plan has29 initial calls covering all26 unique tools, validated against actual source schemas after placeholder substitution. It uses only `eg-qualification-cp60-chat2-20261201` and receipt `eg-qualification-cp60-chat2`. One bounded SHA workflow succeeds; one intentionally mismatching single-attempt control demonstrates pause/resume, needs_approval on retry and cancellation. It does not recreate or resume any CP58/59 DAG. It includes expected semantic results, bounded Cron polling, persistence/readback and truthful handling of races/errors.

**Plan validation is not live execution.** The new independent receipt was not found at observation. The task was requested from the owner while other permitted work continued. No fake ordinary-chat receipt was written by this Codex session. [Per-tool inventory and limits](MCP-INVENTORY.md). Authenticated raw initialize/capabilities/tools/list, full wire schemas, all26 ordinary-client positive calls and catalog persistence after actual reauthorization remain UNVERIFIED. No new Codex/Work session was under this session's control; their availability is not inferred.

## Control channels and real second participant

Execution Guard, Execution Guard Pro, Lab1.0.3 and Execution Guard GitHub READ_ONLY0.9.7 were used within their actual scopes. Plugin Management discovery and read-only app inspection were also used. The existing app remains USER/PRIVATE, package1.0.0, release PluginRelease_e527bf58630881919c67d506d09fd604. Sharing read returned400, cause unestablished; no audience mutation was attempted. Plugin search found no relevant grant-control tool in returned results; this is not a claim that the entire directory was exhaustively searched.

An actual authorized-browser startup attempt failed before opening a page: `the gaas-browser node_repl sandbox cannot be disabled`. No login/session/cookie was inspected. The current Cloud network policy remains restricted/enforced and excludes the direct service/browser destinations. No permission expansion or proxy/sandbox bypass was attempted. Existing authorized GitHub Actions was used as the established backend qualification route, not as a proxy to an authenticated ChatGPT account.

No independently authorized real second participant/account has been supplied. Production intentionally requires configured owner identity before granting access. A real participant can safely test this denial if the platform offers access to the existing private app; no GitHub repo, PAT, Cloudflare or production-data permission is needed. The upstream scope is read:user. **Such an entry denial is narrower than the original two-authorized-owner resource-isolation requirement**, which covers Projects, Checkpoints, Tasks, Workflows, DAG, Memory, History, Evidence, Scheduler, Recovery and administration. N is not silently narrowed or converted to PASS/N/A. It remains BLOCKED until an agreed isolated scenario with actual real identities is implemented without altering production ACL.

[Exact owner steps and ready support request](CP60-OWNER-ACTIONS.md) identify the app, endpoint, allowed CIMD/callback, current grant-replacement risk, safe participant requirements and the browser failure. They do not ask for secrets, broader scope, a paid plan or a duplicate app. No support/email message was sent on behalf of the owner.

## Production and preserved qualifications

Production remains0.6.0, main `750471047faae58a8874de7915d7bc11819165de`, Worker Version `d22e328d-1dea-41e2-ae6b-bb1f9f671ece`, Deployment `db1cdae7-dd75-41a8-900b-37bc909a6f6b`, traffic100%. Both new backend probes assert this identity before/after. Main was independently read; deployed runtime/config files remain identical. No deployment, merge, migration, resource deletion, app registration/update, ACL modification or paid resource was performed. No critical regression or rollback trigger was observed. Primary owner authorization remains working.

All18 closed criteria retain original evidence/scope. CP59 cross-chat DAG is completed7/7; it was not restarted. Backup & Restore, source archive build and unchanged CI were not repeated. The retained backup is specific to its documented prior snapshot; later qualification checkpoints are not automatically included. Original source archive SHA256 remains `43c79c5e45ae0b862d0dcbeaf70e3424c0c8ca7959ad62bfe82d2dc575969bcd`. Universal SQLite REAL remains UNQUALIFIED; FAIL CLOSED and FEATURE FREEZE remain active.

## New evidence provenance

|Object|Original source|SHA256|
|---|---|---|
|Authorization surface|[artifact15454284897](https://github.com/19wolfalone92/Execution-Guard/actions/runs/46582323470/artifacts/15454284897)|b09264f264d2ece39a58366066f30a5e3633202bb7860cfcec8e105d1638ce51|
|Incremental RFC7009 invalid-token probe|[artifact15455104188](https://github.com/19wolfalone92/Execution-Guard/actions/runs/46582655594/artifacts/15455104188)|b39fd9a5f2fc7c57e36d68fc75e38f8fff1a4d1ff98460bea6a90873ba69b197|

Both original ZIPs were downloaded and checked for outer digest, CRC, exact inner JSON membership, repository/run/SHA identity and declared narrow scope. Original inner bytes are preserved in CP60-AUTH-SURFACE.json and CP60-RFC7009-INVALID.json. CP60-PINNED-OAUTH-SAFETY.json is labelled static dependency analysis; CP60-CONTROL-CHANNELS.json records actual tool observations, not a signed OAuth transcript. The new handoff is explicitly prospective.

## Release decision

[All23 criteria compared with CP59](ACCEPTANCE.md):18 PASS/4 PARTIAL/1 BLOCKED, **0 newly fully closed**. No mandatory requirement was removed. **NO GO** for full operational acceptance and GitHub Release publication while H/I/J/N/W remain open. Healthy production remains preserved. Required next evidence is the real ordinary-client receipt, a platform-supported independent approved-client grant/transport capture, and a real second-participant isolated security scenario. A new checkpoint is justified by the new production route evidence and exact pinned-dependency safety finding; it must not claim any unexecuted lifecycle or handoff result.

## Durable final checkpoints

Main **revision60** and Codex **revision16** were saved with optimistic locking and independently read back through MCP with exact value-string equality. Main60 points to verified Codex16. They contain the new route probes, exact dependency digest/risk, unchanged18/4/1 matrix, pending ordinary receipt, owner action links and preservation safeguards; this is new evidence rather than a checkpoint containing only repeated limits. [Metadata](checkpoint-readback.json). [Current document checksums](CP60-SHA256SUMS).
