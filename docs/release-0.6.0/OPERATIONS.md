# Execution Guard Pro 0.6.0

Production работает на коммите `750471047faae58a8874de7915d7bc11819165de`.
Worker Version ID: `d22e328d-1dea-41e2-ae6b-bb1f9f671ece`.
Deployment ID: `db1cdae7-dd75-41a8-900b-37bc909a6f6b`, traffic 100%.
Статус выпуска: **PRODUCTION RELEASED — QUALIFICATION PARTIAL**.

## Доказательства

- [Контролируемый выпуск и окончательный Preflight](https://github.com/19wolfalone92/Execution-Guard/actions/runs/46361523280).
- [Pre-merge gate](https://github.com/19wolfalone92/Execution-Guard/actions/runs/46360889613).
- [Свежий backup и независимое восстановление, attempt 7](https://github.com/19wolfalone92/Execution-Guard/actions/runs/46234384014/attempts/7).
- [Production Cron и Project Memory](https://github.com/19wolfalone92/Execution-Guard/actions/runs/46362239734).
- [Production security и фактические storage classes](https://github.com/19wolfalone92/Execution-Guard/actions/runs/46362716880).

Окончательный Preflight проверил **22 условия**, без blockers. Исторические отчёты с числом 21 не являются точным подсчётом текущих проверок. Выпуск использовал отдельную ветку `release/eg060-controlled`, commit `6b53c79534936886c2db064f0d825d29d9c7e700`. В ней исправлена проверка возраста неизменяемых CI-результатов точного SHA и обработка уже слитого PR. Проверки актуальности owner receipt, живой версии Preview и backup/snapshot сохранены. Production runtime не менялся относительно квалифицированного кандидата.

До merge прошёл gate с backup attempt 5. После merge guard обнаружил внешнее изменение checkpoint в исходной D1 и запретил продвижение старого снимка. Перед deployment заново выполнены backup attempt 7, независимый verifier, Preflight и сверка всех исходных таблиц. Промежуточные инженерные checkpoints этого выполнения до переключения production не записывались.

## Домен данных и резервное восстановление

Квалификация относится к фактическим значениям TEXT, INTEGER и NULL в снимке перед выпуском. BLOB и TEXT с NUL проверялись отдельно в Preview; штатный SQL export разрешён только при доказанной точности конкретного набора. Универсальная поддержка SQLite REAL не подтверждена.

Для каждой последующей backup/release операции необходимо повторять чтение каталога всех таблиц/столбцов и точных типизированных проекций. Неподдерживаемая storage class, неполный экспорт или несовпадение schema/row fingerprints должны останавливать gate. Bookmark не является единственным доказательством согласованности.

Изолированная полная копия перед выпуском сохранена в D1 `ed5f33a8-7d14-446e-aeaf-fe1664fe9b80`, имя `execution-guard-backup-46234384014-a7`. Её нельзя подключать к Preview или удалять. Public Actions artifacts содержат только редактированные доказательства, без production SQL и OAuth-записей. Снимок до выпуска не включает последующие разрешённые тестовые записи; для следующего выпуска нужен актуальный backup.

## Откат

Предыдущий Worker Version ID: `5e92da5d-3426-469c-9f17-2540e0eae72d`.
Предыдущий Deployment ID: `7f54edfb-19bd-4020-9b61-84f9eab40daf`.
Откат в production не выполнялся. Release controller содержит автоматический возврат предыдущей версии при критической ошибке после переключения. Применённая миграция добавила таблицы/индексы, сохранив старые схемы и все исходные значения.

При необходимости использовать официальный Wrangler route с проверкой account, Worker, текущей версии и bindings. Смена Worker не откатывает D1. Нельзя восстанавливать старую D1 поверх новых записей: сначала сохранить и согласовать изменения, затем квалифицировать отдельное восстановление и повторно проверить health, OAuth и данные.

## Клиентская активация — CP58

В текущей ранее созданной сессии Codex доступны26 инструментов; все26 реально вызваны. Повторять Update tools для этой сессии не требуется. App ID, endpoint, OAuth и package1.0.0 сохранены. Независимый ordinary ChatGPT подтвердил каталог26 и продолжение того же DAG. Все26 положительных вызовов в ordinary ChatGPT, отдельное покрытие новых/старых сессий и доступность после reauthorization ещё не проверены. Raw authenticated tools/list не получен: источник schemas и SDK registry обозначены отдельно.

Текущее состояние CP59: project `eg-qualification-cp58-20261201`, revision4; workflow `ecc5cbc2-21b4-4be4-8ec4-9296c4036842` — SUCCEEDED7/7. Независимый чат уже выполнил resume, Cron завершил оставшиеся шаги; execution_finalize и семь SHA-256 проверены. Не повторять resume и завершённые операции. Исторический PAUSED4/7 сохранён в отчёте CP58.

Production свежий OAuth lifecycle проверять только через поддерживаемый изолированный grant, не отзывая активное подключение владельца. Второй реальный аккаунт пока не предоставлен; owner-only ограничения сохраняются. Полная приёмка и GitHub Release остаются HOLD. См. FINAL-REPORT.md и ACCEPTANCE.md.

## Результат возобновления

После возобновления из checkpoint56/12 полный текущий снимок8 таблиц восстановлен в новой изолированной D1 `a8664ce5-d87d-4520-8706-6d3c167831a2` (`execution-guard-backup-46521305414-a1`). [Независимый verifier](https://github.com/19wolfalone92/Execution-Guard/actions/runs/46521305414) подтвердил85 строк,852 значения, схему, типы и порядок workflow steps. Source snapshot `7e9e79e7a3eb1449aed6b6f5163c298cce6a1bbb2cf491d58529c17ce09bab1e`; SQL SHA256 `8999f6c67448228fa853032afcae5f6abb65390b4d1654ec3769cbfc06cb8682`,173649 bytes. Это квалификация конкретного снимка; последующие изменения checkpoints относятся к более позднему состоянию.

Владелец отдельно разрешил освобождение одного слота. Удалена только старая синтетическая SOURCE D1 `3e05216a-d805-4b0e-af41-f57df7d71430`; до и после удаления проверена идентичная сохранённая копия `b26f316a-a47c-4266-a553-a580fc6568a0`, fingerprint `bbdd7e30c863d7588d563d5137690ba391b2c659504d4aa495f12babd1a1f990`. Ни один production backup не удалён. Снова заняты10 бесплатных слотов; следующий новый remote restore требует свободного слота или отдельно согласованного решения о хранении. Автоматическое удаление резервных копий не включено.

Архив исходников исправлен: `TZ=UTC git archive` и жёсткий SHA256 `43c79c5e45ae0b862d0dcbeaf70e3424c0c8ca7959ad62bfe82d2dc575969bcd`. Прежний hash `bab7de…` получался из-за ZIP timestamps Europe/Minsk. Все56 файлов одинаковы; CRC, имена, Git blobs, скачанный GitHub artifact и manifest проверены независимо. Ограничение SHA не отключалось.

Maintenance backup pipeline выполняет только backup/restore и не предоставляет разрешения на deployment. Исторический Preflight22/22 не заменяет незавершённые текущие критерии H/I/J/N/O/V/W. FEATURE FREEZE сохраняется. Платные ресурсы и новые credentials не создавались.

## CP59 superseding continuity state

DAG ecc5cbc2-21b4-4be4-8ec4-9296c4036842 is SUCCEEDED7/7, all first attempts. Do not resume or recreate it. Receipt eg-qualification-cp58-chat2 r1 is preserved; saved result checkpoint eg-qualification-ecc5cbc2-21b4-4be4-8ec4-9296c4036842 r1 matches snapshot9f9d67d441104730e0791f2c1f119108d458539b6968c94d65ea8699025cd99b. Synthetic project memory4 supersedes old awaiting-chat3; history remains. Older PAUSED/ordinary-chat-pending statements describe CP58 only.

Remaining H/I/J/N/W require a supported isolated OAuth grant/capture, ordinary-client all26 positive execution and post-reauthorization catalog test, plus an authorized real second participant in an approved isolated security scenario. A non-owner rejection alone cannot prove two-owner partition isolation. Do not revoke the primary owner grant, expose tokens, enable Preview browser qualification in production, or create a duplicate app. No public Release while mandatory gates remain open.

## CP60 authorization safety and remaining external execution

Do not use Connect another account/Reconnect on the existing registered-client tuple as an isolation test: pinned OAuth1.3.0 replaces matching grants by default. Actual production metadata exposes RFC7009 revocation at /oauth/token, not /oauth/revoke. Invalid-token200 is expected and does not prove a real grant was revoked. Never revoke the working grant or read token values. Only one retained registered-client grant key was observed in metadata; no value read.

Use CP60-OWNER-ACTIONS.md for exact supported-interface investigation and the ordinary ChatGPT26-call handoff. Receipt target eg-qualification-cp60-chat2 is separate from completed CP58/59 receipt. Keep old completed workflows intact. No new release, deployment or additional paid resource while H/I/J/N/W remain open.
