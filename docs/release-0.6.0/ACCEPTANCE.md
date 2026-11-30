# Acceptance Matrix A–W

Production: 0.6.0; main `750471047faae58a8874de7915d7bc11819165de`. Candidate `c248e177613b75111f10d32d67cf309406160ca1`; identical source tree. Original requirement labels preserved from Codex checkpoint revision9. Overall: **PRODUCTION RELEASED — QUALIFICATION PARTIAL**.

16 PASS / 3 PARTIAL / 2 BLOCKED / 2 UNVERIFIED. PASS rows apply only to the stated environment and scope. No FULL PASS.

|ID|Исходное требование|Статус|Среда|Фактическая проверка и ограничения|Доказательство|
|---|---|---|---|---|---|
|A|Исходное состояние|PASS|GitHub / checkpoints|Current main, merged PR, exact tree and original evidence read independently.|PR5;46361523280|
|B|Путь CI и выпуска|PASS|GitHub Actions / Cloudflare|Official Wrangler route qualified and used; Git build 10000/9109 remains unresolved.|46361523280|
|C|Preview точного SHA|PASS|Preview|Exact candidate c248e17 and existing a72c30e5 version retained; 28/28 qualification.|46234384005/141276104278|
|D|Изоляция D1 и KV|PASS|Preview / Production|Separate Preview D1/KV; production Preview-only routes all404.|46234384005;46362716880|
|E|Инженерные тесты|PASS|Exact candidate / workerd|171/171 and581/581 applicable through identical production tree.|46234388172;46234384079;main tree ac3e3487|
|F|Резервный снимок production D1|PASS|Production D1 before cutover|Fresh native export145370 bytes;532 typed values; stable snapshot and independent verifier.|46234384014/attempts/7|
|G|Развёртывание 0.6.0|PASS|Production|0.6.0, version d22e328d, deployment db1cdae7, traffic100%; health and legacy preservation verified.|46361523280|
|H|Реальный OAuth владельца 0.6.0|PARTIAL|Preview / Production OAuth|Fresh live owner Preview PASS; production existing owner grant works. Fresh production PKCE authorization unverified.|b14f54b8 receipt;Codex whoami|
|I|Refresh и rotation 0.6.0|PARTIAL|Preview / Production OAuth|Fresh Preview refresh/rotation PASS. Production refresh/rotation has not been directly exercised.|b14f54b8 receipt|
|J|26 доступных инструментов ChatGPT|BLOCKED|Codex / ChatGPT connector|Only6 tools exposed in this Codex session; ordinary ChatGPT and Work availability unverified.|live tool inventory;6 real production calls|
|K|Многоэтапный production DAG|PASS|Production|Production Cron DAG 3d6ba142-f7ea-4784-8c6c-ea5b399154c9 SUCCEEDED,7/7 first attempts. Seeded by authorized administrative application entrypoint; execution exclusively production Cron.|46362239734/141659775393;|
|L|Recovery Engine|PASS|Isolated remote Preview|14/14 Recovery Engine scenarios; production dangerous fault injection intentionally excluded.|46234384005|
|M|Память и непрерывность|PASS|Production / Preview|Dedicated project create/update/history/resume via authorized administrative functions; real MCP checkpoint persistence and concurrent CAS.|46362239734;Codex checkpoint probe rev2|
|N|Изоляция двух реальных владельцев|UNVERIFIED|Two real owners|Second real owner unavailable; workerd simulations do not prove live cross-owner isolation.|46234384079|
|O|Реальное выполнение всех MCP tools|PARTIAL|Preview / Production MCP|Preview26/26 live; production6/6 positive through connector and26/26 unauthenticated requests denied. Other20 positive calls and authenticated tools/list unverified.|b14f54b8;46362716880;Codex calls|
|P|Независимая проверка DAG evidence|PASS|Production DAG|Independent7/7 result hashes, semantic execution_finalize verified, persisted checkpoint independently reread through real MCP.|46362239734/141659775393;eg-qualification-3d6ba142-f7ea-4784-8c6c-ea5b399154c9|
|Q|Прикладной GitHub read из Worker|PASS|Production Worker|Production Cron performed authenticated repository, branch HEAD and Actions reads successfully on first attempts.|46362239734/141659775393;|
|R|Production Cron 0.6.0|PASS|Production Cron|Real scheduled health and SHA256 tasks succeeded first attempt; no manual production tick.|00164bc3;8369babb;5a6a8ca3;46362239734|
|S|Сохранность после redeploy|PASS|Production / Preview|All pre-existing production table rows and schemas preserved after additive migration and promotion; Preview redeploy persistence retained.|46361523280;46234384005|
|T|Браузерный отчёт и receipt|PASS|Preview owner receipt|Exact new server receipt independently read, bound to current SHA/version, all26 and seven hashes verified before cutover.|46234384014/attempts/7;46361523280|
|U|Изолированное восстановление production|PASS|Isolated D1|Independent verifier reread all restored schema/typed rows and checked provenance. Restore ed5f33a8 retained.|46234384014/141657862148|
|V|Межчатовое продолжение|UNVERIFIED|Two independent supported chats|Separate real cross-chat continuation has not been performed.|Current session is insufficient|
|W|Регистрация 26 через Update tools|BLOCKED|ChatGPT app UI|Update tools needs owner action. Cloud browser chatgpt.com denied by network policy; app not recreated.|UI Domain forbidden; current6-tool catalog|

`ledger.json` normalizes PARTIAL rows to UNVERIFIED solely for the Execution Guard structural validator; `matrix_status` preserves the original status. This normalization cannot turn incomplete criteria into PASS.
