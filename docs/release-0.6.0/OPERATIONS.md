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

## Клиентская активация

В ChatGPT: настройки → приложения → существующее **Execution Guard pro** → **Update tools**. Сохранить существующий endpoint `https://execution-guard.19wolf-alone92.workers.dev/mcp-private` и OAuth-подключение. Приложение не пересоздавать.

После обновления отдельно подтвердить фактический `tools/list`, регистрацию, доступность и позитивное выполнение всех 26 инструментов. Preview receipt 26/26 и production отказ 401 для всех 26 имён не доказывают позитивное выполнение всех инструментов в production или ChatGPT.

Для завершения эксплуатационной приёмки также требуются свежий production OAuth/refresh/rotation, второй реальный владелец для проверки изоляции и продолжение в двух независимых поддерживаемых чатах. Недоступные среды остаются UNVERIFIED. GitHub Release v0.6.0 пока не опубликован.
