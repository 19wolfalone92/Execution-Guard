# HISTORICAL CP57 REPORT — superseded by FINAL-REPORT.md

# Execution Guard Pro0.6.0 — итог возобновлённой квалификации

**PRODUCTION RELEASED — QUALIFICATION PARTIAL. Полная эксплуатационная готовность пока не доказана.**

Состояние восстановлено из основного checkpoint56 и Codex12. Более свежих ревизий при начальном чтении не было. Merge и production deployment повторно не выполнялись.

|Объект|Проверенное состояние|
|---|---|
|PR5|MERGED; [PR](https://github.com/19wolfalone92/Execution-Guard/pull/5)|
|Production|0.6.0, traffic100%|
|Main SHA|`750471047faae58a8874de7915d7bc11819165de`|
|Qualified candidate|`c248e177613b75111f10d32d67cf309406160ca1`|
|Source tree обоих коммитов|`ac3e3487b7a49bcae06e15e91a03965777a63917`|
|Worker Version|`d22e328d-1dea-41e2-ae6b-bb1f9f671ece`|
|Deployment|`db1cdae7-dd75-41a8-900b-37bc909a6f6b`|
|Production DAG|`3d6ba142-f7ea-4784-8c6c-ea5b399154c9`, SUCCEEDED,7/7 first attempts|
|Production Cron|PASS; ранее подтверждённое реальное исполнение сохранено|
|Health / D1 / existing OAuth grant|PASS; свежая read-only проверка, существующий владелец и eg:read/eg:write|
|Backup/restore текущего снимка8 таблиц|PASS с независимым verifier|
|Archive SHA256|PASS после исправления timezone|
|Matrix A–W|16 PASS /4 PARTIAL /2 BLOCKED /1 UNVERIFIED|
|GitHub Release|Не опубликован; незавершённые обязательные критерии не обходились|

## Исправление выпускного архива

Причина — часовой пояс процесса `git archive`: ZIP DOS timestamp был08:39:22 в Europe/Minsk и05:39:22 в UTC. Побайтно одинаковы все56 файлов и пути; различались только date_time контейнера. Проверка двух вариантов воспроизвела оба hash. Зафиксирован `TZ=UTC`; жёсткая проверка SHA256 сохранена. CI дополнительно сравнивает каждый файл с точным Git blob, запрещает пропуски/дубликаты и проверяет CRC.

Корректный архив `Execution-Guard-0.6.0-7504710.zip`: SHA256 **43c79c5e45ae0b862d0dcbeaf70e3424c0c8ca7959ad62bfe82d2dc575969bcd**. [Первый успешный CI](https://github.com/19wolfalone92/Execution-Guard/actions/runs/46519157429), artifact15426426668. Digest внешнего GitHub ZIP: `2ddfd11ad98a414c1f3197658f6ef65ab65f71009869d58b9f5d596f2eb82c34`. Скачанные байты, внутренний ZIP,56 Git blobs и все RELEASE-SHA256SUMS независимо сверены. Старый timezone-dependent архив и однобайтовое повреждение корректно отвергнуты.

## Текущие backup, data domain и remote restore

[Workflow46521305414](https://github.com/19wolfalone92/Execution-Guard/actions/runs/46521305414), квалификационный SHA `ac88758e6c4410aa6bc7bc27329685a5d9f07567` (не production SHA).

- Producer job142210495204; artifact15427591962; digest `9267b6c2bc3e56ce68a7937ec99d2d9c6769a0818154c8d4cb6c995302712090`.
- Отдельный verifier job142210877509; artifact15427292528; digest `cf2a143c3a3c402847b85313a8b5c6123900adf9d3fd94d6e5fca8738b91fc8f`.
- Сохранённая изолированная D1 `a8664ce5-d87d-4520-8706-6d3c167831a2`, имя `execution-guard-backup-46521305414-a1`.
- Native Export173649 bytes; SQL SHA256 `8999f6c67448228fa853032afcae5f6abb65390b4d1654ec3769cbfc06cb8682`.
- Snapshot SHA256 `7e9e79e7a3eb1449aed6b6f5163c298cce6a1bbb2cf491d58529c17ce09bab1e`; schema `87d18e86ab47f0ecf47e21290d75acc03a72cd733c0d60d085dc06073de7b405`.
-8 таблиц,85 строк,852 значения: TEXT538, INTEGER194, NULL120; BLOB0, NUL TEXT0, неподдерживаемых REAL нет.

Независимый job заново прочитал исходную и восстановленную D1, сравнил схему, полные типизированные строки, порядок workflow steps, domain, quick_check и foreign keys, проверил repository/workflow/run/job/SHA/artifact identity, время и digest оригинального producer artifact. Deployment остался прежним. JSON producer сам по себе оставлен PARTIAL до отдельного verifier PASS. Оригинальные artifacts скачаны и перепроверены вне producer job. Production SQL и OAuth records не публиковались.

До этого отдельно прошли текущий экспорт всех8 таблиц и локальное восстановление ([workflow46519980277](https://github.com/19wolfalone92/Execution-Guard/actions/runs/46519980277)). Локальная SQLite не выдавалась за remote D1. Один read-only запрос получил HTTP500/code7500; job остановился и успешно прошёл отдельную повторную проверку. Потери данных и критической ошибки production не обнаружено.

Старый pre-cutover backup `ed5f33a8…` повторно прочитан и совпал с исходным fingerprint. Все прежние production backups сохранены. Для нового восстановления требовался слот: по отдельному разрешению владельца удалена только синтетическая SOURCE D1 `3e05216a…`,11 тестовых строк. Её идентичная квалифицированная копия `b26f316a…` сохранена и проверена после удаления. Новые платные ресурсы и токены не создавались.

Это доказательство конкретного снимка, а не тождества всех будущих состояний. Финальные инженерные checkpoints записываются уже после завершённой проверки. Все последующие backup/release операции должны вновь проверять фактические storage classes и полноту. Универсальная поддержка SQLite REAL остаётся **UNQUALIFIED**; FAIL CLOSED сохранён.

## MCP, OAuth и межчатовая память

[Полный поимённый inventory26 инструментов](MCP-INVENTORY.md) разделяет Preview, production, Codex, ordinary ChatGPT и Work. Preview26/26 live — подтверждённый исторический результат точного кандидата; production6/6 positive через текущий connector и26/26 unauthorized denials — отдельные доказательства. Позитивные production вызовы остальных20, live authenticated tools/list и клиентская доступность26 ещё не подтверждены.

Приложение сохранено: тот же endpoint/OAuth/App ID, package1.0.0. Доступного API Update tools нет; chatgpt.com исключён действующей сетевой политикой среды. Сетевые ограничения и Developer Mode не обходились. Владелец получил точную инструкцию Update tools; подтверждения результата пока нет.

Из ordinary ChatGPT восстановлен fixture `eg-cross-chat-qualification-060` revision3 и задача `59093209…` с исходным digest `25551f89c9ba17e33d6d29979b18e7b3b163269a2279208dab7e3d2af1696bec`. В независимом Codex продолжена запись до revision4, повторно прочитана, исходная задача не отправлялась заново. Это PASS для checkpoint/legacy-task continuity и **PARTIAL** для полного критерия V: межчатовые Project Memory и DAG пока недоступны через6-tool client.

Fresh production PKCE/authorization/refresh/rotation/revocation lifecycle не подменялся Preview или эмуляцией. Существующий production grant проверен. Второго реального владельца нет; моделируемая изоляция не объявлена live cross-owner PASS.

## Проверки и сохранение FEATURE FREEZE

Production source/main и Preview не менялись, redeploy/merge не повторялись. Квалификационные исправления находятся в `qualification/eg060-production`. Существующие171 engineering tests и581 workerd checks применимы к неизменившемуся production tree; не запускались повторно без причины. Для затронутых backup/type guards прошли109/109 существующих проверок и10 отрицательных provenance cases. Default audit-branch guard сохранён; новая фиксированная квалификационная ветка принимается только при проверенном workflow/run/SHA/artifact identity.

[Полная сравнительная матрица23 критериев](ACCEPTANCE.md), [машинные доказательства](evidence.json), [backup producer](operational-backup.json), [независимый verifier](operational-verification.json). Структурный валидатор и Execution Guard Lab не выдаются за независимую проверку внешних фактов.

## Rollback и решение о готовности

Rollback не выполнялся: критического дефекта runtime не выявлено. Предыдущий Worker `5e92da5d-3426-469c-9f17-2540e0eae72d`, deployment `7f54edfb-19bd-4020-9b61-84f9eab40daf` сохранены. Старые таблицы/данные прошли проверку после аддитивной миграции и переключения; controller содержит возврат предыдущего Worker при критической ошибке. D1 не откатывалась и не перезаписывалась; нельзя восстанавливать старую копию поверх новых записей.

**Решение:** сохранять работающий production0.6.0 и FEATURE FREEZE. Полную эксплуатационную готовность и публичный GitHub Release пока не подтверждать. Незакрыты H/I/J/N/O/V/W: production OAuth lifecycle,26-client registration/execution, второй реальный владелец и полное межчатовое Project Memory/DAG продолжение. Cloudflare Git build10000/9109 остаётся ограничением неиспользуемого пути; официальный Wrangler route реально выполнил выпуск. После нового remote restore снова заняты10 бесплатных слотов: для следующего нового восстановления потребуется свободный слот либо отдельно согласованная политика хранения; старые backups автоматически не удаляются.

## Итоговые checkpoints

Основной `execution-guard-0-6-0`: **revision57**. Дополнительный `execution-guard-0-6-0-codex`: **revision13**. Оба сохранены с optimistic locking и повторно прочитаны: строки value совпали точно. Основной checkpoint ссылается на дополнительный13. [Метаданные повторного чтения](checkpoint-readback.json). Предыдущие56/12 явно обозначены как исторические; архивный FAIL и quota-blocked backup в них заменены подтверждёнными результатами этого выполнения.
