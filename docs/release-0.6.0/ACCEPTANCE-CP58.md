Historical CP58 baseline; superseded by CP59 current report.

# Acceptance A–W — CP58 comparative qualification

Production main `750471047faae58a8874de7915d7bc11819165de`; original23 requirements preserved. Overall **PRODUCTION RELEASED — QUALIFICATION PARTIAL / NO GO for full acceptance**.

Revision57:16 PASS /4 PARTIAL /2 BLOCKED /1 UNVERIFIED. Current: **17 PASS /5 PARTIAL /1 BLOCKED /0 UNVERIFIED**. Fully closed since57: **one criterion, O**. J/W improved BLOCKED→PARTIAL; N reclassified UNVERIFIED→BLOCKED because the required authorized participant is missing.

|ID|Original requirement|Revision57|Current|Environment|Actual test and remaining limit|Evidence|
|---|---|---|---|---|---|---|
|A|Исходное состояние|PASS|PASS|GitHub / checkpoints|Current main, merged PR, exact tree and original evidence read independently.|PR5;46361523280|
|B|Путь CI и выпуска|PASS|PASS|GitHub Actions / Cloudflare|Official Wrangler route qualified and used; Git build 10000/9109 remains unresolved.|46361523280|
|C|Preview точного SHA|PASS|PASS|Preview|Exact candidate c248e17 and existing a72c30e5 version retained; 28/28 qualification.|46234384005/141276104278|
|D|Изоляция D1 и KV|PASS|PASS|Preview / Production|Separate Preview D1/KV; production Preview-only routes all404.|46234384005;46362716880|
|E|Инженерные тесты|PASS|PASS|Exact candidate / workerd|171/171 and581/581 applicable through identical production tree.|46234388172;46234384079;main tree ac3e3487|
|F|Резервный снимок production D1|PASS|PASS|Production D10.6.0|Fresh eight-table native export173649 bytes;85 rows/852 values; exact stable snapshot, isolated restore and independent original-artifact verifier. All previous backups retained.|46521305414/142210495204;15427591962|
|G|Развёртывание 0.6.0|PASS|PASS|Production|0.6.0, version d22e328d, deployment db1cdae7, traffic100%; health and legacy preservation verified.|46361523280|
|H|Реальный OAuth владельца 0.6.0|PARTIAL|PARTIAL|Preview / Production OAuth|Fresh live owner Preview PASS; production existing owner grant works. Fresh production PKCE authorization unverified.|b14f54b8 receipt;Codex whoami|
|I|Refresh и rotation 0.6.0|PARTIAL|PARTIAL|Preview / Production OAuth|Fresh Preview refresh/rotation PASS. Production refresh/rotation has not been directly exercised.|b14f54b8 receipt|
|J|26 доступных инструментов ChatGPT|BLOCKED|PARTIAL|Existing Codex / ordinary ChatGPT pending|Current existing Codex session exposes26/26, all invoked. Ordinary ChatGPT new/old chats and after reauthorization not observed; separate chat receipt not received.|CODEX-REGISTERED-CONTRACTS.json; CP58-CLIENT-OBSERVATIONS.json|
|K|Многоэтапный production DAG|PASS|PASS|Production|Production Cron DAG 3d6ba142-f7ea-4784-8c6c-ea5b399154c9 SUCCEEDED,7/7 first attempts. Seeded by authorized administrative application entrypoint; execution exclusively production Cron.|46362239734/141659775393;|
|L|Recovery Engine|PASS|PASS|Isolated remote Preview|Existing14/14 isolated remote Preview engine cases retain applicability. Synthetic identities and injected external429/503/timeout responses are not live production outages or actual OpenAI limit/WebSocket failures.|46234384005|
|M|Память и непрерывность|PASS|PASS|Production / Preview|Dedicated project create/update/history/resume via authorized administrative functions; real MCP checkpoint persistence and concurrent CAS.|46362239734;Codex checkpoint probe rev2|
|N|Изоляция двух реальных владельцев|UNVERIFIED|BLOCKED|Live independently authorized second account|No second authorized real account/session supplied. Production is strictly owner-only; no synthetic identity or configuration weakening counts as live owner isolation.|security.mjs:isOwner;gateway.mjs:lookupGithubOwner; external participant pending|
|O|Реальное выполнение всех MCP tools|PARTIAL|PASS|Production MCP, dedicated logical test project|Real positive calls of all26 named tools checked. Stored mutations/evidence corroborated independently. github_commit_status pending/0 correctly matches independent GitHub API; not CI success evidence.|CP58-CLIENT-OBSERVATIONS.json;46525534098/142225418042|
|P|Независимая проверка DAG evidence|PASS|PASS|Production DAG|Independent7/7 result hashes, semantic execution_finalize verified, persisted checkpoint independently reread through real MCP.|46362239734/141659775393;eg-qualification-3d6ba142-f7ea-4784-8c6c-ea5b399154c9|
|Q|Прикладной GitHub read из Worker|PASS|PASS|Production Worker|Production Cron performed authenticated repository, branch HEAD and Actions reads successfully on first attempts.|46362239734/141659775393;|
|R|Production Cron 0.6.0|PASS|PASS|Production Cron|Real scheduled health and SHA256 tasks succeeded first attempt; no manual production tick.|00164bc3;8369babb;5a6a8ca3;46362239734|
|S|Сохранность после redeploy|PASS|PASS|Production / Preview|All pre-existing production table rows and schemas preserved after additive migration and promotion; Preview redeploy persistence retained.|46361523280;46234384005|
|T|Браузерный отчёт и receipt|PASS|PASS|Preview owner receipt|Exact new server receipt independently read, bound to current SHA/version, all26 and seven hashes verified before cutover.|46234384014/attempts/7;46361523280|
|U|Изолированное восстановление production|PASS|PASS|Isolated remote D1|New a8664ce5 restore: all8 tables, schema, typed rows and workflow row order independently equal; quick_check and foreign keys pass.|46521305414/142210877509;15427292528|
|V|Межчатовое продолжение|PARTIAL|PARTIAL|Codex → independent ordinary chat pending|Project rules/history1/2/3 persisted. New real MCP DAG ecc5cbc2 is PAUSED after4 first-attempt successful steps; remaining3 preserved for independent chat resume. No chat2 receipt yet.|eg-qualification-cp58-20261201 r3;ecc5cbc2;46525534098|
|W|Регистрация 26 через Update tools|BLOCKED|PARTIAL|Existing app/Codex current registry|Registration26 and all26 root parameter/required sets match source. Same app/endpoint/OAuth/package1.0.0 retained. Authenticated raw tools/list and full wire schema/client parity not captured.|CODEX-REGISTERED-CONTRACTS.json;MCP-SOURCE-REFERENCE.json|

H/I/J/N/V/W remain open. No criterion was replaced by the historical22/22 preflight or a self-generated JSON PASS. PARTIAL becomes UNVERIFIED only in the structural validator while matrix_status preserves the actual classification. All Preview/CI source equivalence refers to unchanged candidate c248e177… and production tree ac3e3487…; current supplementary readback runs use their separate qualification SHA.
