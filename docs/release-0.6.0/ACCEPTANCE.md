# Acceptance Matrix A–W — сравнительная квалификация

Production main `750471047faae58a8874de7915d7bc11819165de`; qualified candidate `c248e177613b75111f10d32d67cf309406160ca1`, identical tree. Status **PRODUCTION RELEASED — QUALIFICATION PARTIAL**.

Базовая матрица checkpoint56:16 PASS /3 PARTIAL /2 BLOCKED /2 UNVERIFIED. Текущая: **16 PASS /4 PARTIAL /2 BLOCKED /1 UNVERIFIED**. Исходные23 требования сохранены. V улучшен до PARTIAL; F/U получили новое подтверждение всех8 таблиц после выпуска.

|ID|Исходное требование|Было|Сейчас|Среда|Проведённая проверка и ограничения|Оригинальное доказательство|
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
|J|26 доступных инструментов ChatGPT|BLOCKED|BLOCKED|Codex / ChatGPT connector|Ordinary ChatGPT baseline and current Codex expose6 tools. Existing app remains1.0.0; Update tools pending; no app recreation or permission weakening.|live tool inventory;6 real production calls|
|K|Многоэтапный production DAG|PASS|PASS|Production|Production Cron DAG 3d6ba142-f7ea-4784-8c6c-ea5b399154c9 SUCCEEDED,7/7 first attempts. Seeded by authorized administrative application entrypoint; execution exclusively production Cron.|46362239734/141659775393;|
|L|Recovery Engine|PASS|PASS|Isolated remote Preview|14/14 Recovery Engine scenarios; production dangerous fault injection intentionally excluded.|46234384005|
|M|Память и непрерывность|PASS|PASS|Production / Preview|Dedicated project create/update/history/resume via authorized administrative functions; real MCP checkpoint persistence and concurrent CAS.|46362239734;Codex checkpoint probe rev2|
|N|Изоляция двух реальных владельцев|UNVERIFIED|UNVERIFIED|Two real owners|Second real owner unavailable; workerd simulations do not prove live cross-owner isolation.|46234384079|
|O|Реальное выполнение всех MCP tools|PARTIAL|PARTIAL|Preview / Production MCP|Preview26/26 live; production6/6 positive through connector and26/26 unauthenticated requests denied. Other20 positive calls and authenticated tools/list unverified.|b14f54b8;46362716880;Codex calls|
|P|Независимая проверка DAG evidence|PASS|PASS|Production DAG|Independent7/7 result hashes, semantic execution_finalize verified, persisted checkpoint independently reread through real MCP.|46362239734/141659775393;eg-qualification-3d6ba142-f7ea-4784-8c6c-ea5b399154c9|
|Q|Прикладной GitHub read из Worker|PASS|PASS|Production Worker|Production Cron performed authenticated repository, branch HEAD and Actions reads successfully on first attempts.|46362239734/141659775393;|
|R|Production Cron 0.6.0|PASS|PASS|Production Cron|Real scheduled health and SHA256 tasks succeeded first attempt; no manual production tick.|00164bc3;8369babb;5a6a8ca3;46362239734|
|S|Сохранность после redeploy|PASS|PASS|Production / Preview|All pre-existing production table rows and schemas preserved after additive migration and promotion; Preview redeploy persistence retained.|46361523280;46234384005|
|T|Браузерный отчёт и receipt|PASS|PASS|Preview owner receipt|Exact new server receipt independently read, bound to current SHA/version, all26 and seven hashes verified before cutover.|46234384014/attempts/7;46361523280|
|U|Изолированное восстановление production|PASS|PASS|Isolated remote D1|New a8664ce5 restore: all8 tables, schema, typed rows and workflow row order independently equal; quick_check and foreign keys pass.|46521305414/142210877509;15427292528|
|V|Межчатовое продолжение|UNVERIFIED|PARTIAL|ordinary ChatGPT → Codex|Real checkpoint continuation3→4 and original completed task recovered without resubmission. Cross-chat project_resume and DAG continuation remain UNVERIFIED; not replaced by two calls in one session.|eg-cross-chat-qualification-060 r4;59093209-9b4a-4a86-9816-7179941faa5b|
|W|Регистрация 26 через Update tools|BLOCKED|BLOCKED|ChatGPT app UI|Existing app Update tools still requires owner UI action. No API refresh operation available; chatgpt.com remains excluded by current network policy.|UI Domain forbidden; current6-tool catalog|

SHA в Preview/CI остаётся c248e177…; production75047104… имеет идентичное дерево. Backup workflow ac88758e… — SHA квалификационной программы, а не новый production SHA. Исторический Preflight22/22 относится к моменту переключения, не заменяет незавершённую эксплуатационную приёмку.

Структурный ledger консервативно отображает PARTIAL как UNVERIFIED, сохраняя исходный matrix_status. Валидатор не доказывает подлинность evidence.
