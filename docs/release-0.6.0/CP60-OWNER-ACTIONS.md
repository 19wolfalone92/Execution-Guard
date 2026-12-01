# CP60 — минимальные внешние действия без отключения рабочего подключения

## 1. Обычный ChatGPT: выполнить26 инструментов

Откройте отдельный обычный ChatGPT с существующим Execution Guard pro. Скопируйте блок из [CP60-CHATGPT-INSTRUCTIONS.md](CP60-CHATGPT-INSTRUCTIONS.md); параметры каждого вызова находятся в [JSON](CP60-CHATGPT-26-CALLS.json). Это29 начальных вызовов, покрывающих26 уникальных tools, плюс ограниченные чтения состояния и сохранение receipt. Новые одноступенчатые workflows относятся только к этому клиентскому испытанию. Старые завершённые DAG не трогать.

Верните только revision `eg-qualification-cp60-chat2` и фактический итог. Если испытание уже начато, продолжайте его состояние, не создавайте ресурсы повторно. Никаких токенов, паролей, cookies, headers или HAR в чат. Результаты всех26 нельзя заменить каталогом26 или прошлым Codex-прогоном.

## 2. Отдельная production OAuth-сессия: сначала проверить поддержку отдельного клиента

1. Откройте [ChatGPT Plugins](https://chatgpt.com/plugins), затем существующий Execution Guard pro. В Settings → Plugins также доступна страница подключения. App ID `asdk_app_6b06b104ebcc8191b6ce27689d76a701`, package1.0.0. Приложение не пересоздавать.
2. Только просмотрите Connection/Connected accounts. Если есть Connect another account, НЕ подтверждайте новый вход с тем же registered client: production SDK1.3.0 по умолчанию заменяет его прежний grant. Кнопка сама по себе не доказывает изоляцию.
3. Если поддерживаемый интерфейс явно позволяет создать дополнительную отдельную connection на **уже разрешённом CIMD-клиенте** `https://chatgpt.com/oauth/client.json`, сохранив текущую static-client connection, сообщите наличие этого выбора. Это другой client_id, поэтому установленное правило замещения не должно затронуть зарегистрированный client_id. Не редактируйте глобальный authentication mode приложения и не используйте static ID с Inspector.
4. Если такого выбора нет, отправьте приведённый ниже текст в существующее обращение OpenAI Support №21118282 через [Help Center](https://help.openai.com/). Отправка обращения владельцем нужна потому, что этот сеанс не имеет интерфейса управления отдельными OAuth connections, а браузерный инструмент завершается до открытия страницы. Никаких API-ключей или секретов для этого не требуется.

Текст обращения:

> Нужно завершить квалификацию существующего личного PRIVATE приложения Execution Guard pro: App ID asdk_app_6b06b104ebcc8191b6ce27689d76a701, plugin_asdk_app_6b06b104ebcc8191b6ce27689d76a701, release PluginRelease_e527bf58630881919c67d506d09fd604. Production endpoint https://execution-guard.19wolf-alone92.workers.dev/mcp-private, issuer https://execution-guard.19wolf-alone92.workers.dev.26 tools уже работают; не требуется новое приложение или расширение прав. Есть одна static-client connection. Требуется отдельная connection через уже разрешённый CIMD client_id https://chatgpt.com/oauth/client.json с callback https://chatgpt.com/connector_platform_oauth_redirect, без удаления/замены существующей static connection. Можно ли в поддерживаемом интерфейсе сделать это для того же приложения и получить безопасные протокольные результаты initialize/tools/list и lifecycle без раскрытия токенов? Сервер SDK1.3.0 заменяет старый grant того же user/client/resource; Connect another account с тем же static client небезопасен для рабочей сессии. Просим точную поддерживаемую процедуру, без обхода режима/тарифа/политик и без дублирующего приложения. Также браузерный инструмент текущего Codex-сеанса возвращает `the gaas-browser node_repl sandbox cannot be disabled` до открытия вкладки. Environment ID ccarenv_b64_Y2NhcmVudl80MmNlMmE2YzVmMjA4MTkxYjUwMmJkNTljNDk5YzRiOQ.

После появления поддерживаемой отдельной connection: реальная авторизация владельца с PKCE/state; scopes eg:read/eg:write; протокольные initialize/tools/list до и после повторной авторизации; expiration/refresh/rotation/replay; отзыв ТОЛЬКО точно идентифицированного тестового grant; отказ его просроченных/отозванных access/refresh; чтение прежнего синтетического checkpoint. Нельзя заявить эти результаты по интерфейсному Disconnect или HTTP200 с вымышленным token. Локальный Inspector сейчас не подходит: разрешён только hosted ChatGPT redirect, DCR отсутствует, сторонний client_id получает403.

Публичные параметры: authorization `/authorize`; token и RFC7009 revocation `/oauth/token`; resource `/mcp-private`; S256. Это адреса, не токены. Нельзя присылать code, verifier, access/refresh tokens, Cookie/Authorization или полный HAR. Нужен обезличенный receipt со статусами, хешами схем/результатов, временем, типом тестового клиента и сохранностью основной connection.

## 3. Второй реальный участник

1. Нужен согласившийся реальный участник со своей GitHub-учётной записью, отличной от configured owner, и своим изолированным браузерным/ChatGPT-сеансом. Не передавайте ему свою сессию ChatGPT/GitHub, PAT, Cloudflare token или production credentials.
2. Через разрешённый интерфейс платформы участнику нужна только возможность открыть существующее приложение/авторизацию; не доступ к production records, репозиторию, Actions, D1, KV или R2. GitHub upstream запрашивает только `read:user`. Scope eg:write другому участнику не предоставлять. Приложение сейчас USER/PRIVATE; чтение sharing через доступный API вернуло400, точная причина не установлена. Нельзя считать, что возможность персонального приглашения уже есть, и нельзя слепо публиковать приложение.
3. Если платформа предоставляет ограниченный тестовый доступ к существующему приложению, участник начинает OAuth из своего клиента и выбирает СВОЙ GitHub. Ожидается отказ owner_required до выдачи Execution Guard grant. Сохраните только время, публичную identity участника с его согласия, обезличенный код отказа и факт отсутствия выданного доступа. Пароли участника вводятся им только в GitHub.
4. При отсутствии такого интерфейса попросите поддержку указать способ проверки существующего USER/PRIVATE приложения реальным вторым участником без публикации или копии приложения.

Такой живой отказ подтвердит границу owner-only. Он **не закрывает автоматически** исходное требование полноценного доступа двух авторизованных владельцев с раздельными Projects/Checkpoints/Tasks/Workflows/History/Evidence/Scheduler/Recovery/admin операциями. Production intentionally owner-only: вторая identity не доходит до этих API. Для полного N нужен согласованный изолированный сценарий с двумя реальными identities, без изменения production ACL; до его фактической реализации N остаётся BLOCKED. Критерий не исключён и не заменён входным отказом.

## Официальные основания и ограничения

- [Подключения и несколько аккаунтов](https://help.openai.com/en/articles/20001494-connecting-and-managing-app-accounts-in-chatgpt): дополнительные accounts зависят от приложения/аккаунта. Это не гарантия изоляции grants на нашем сервере.
- [OAuth/CIMD/DCR в ChatGPT](https://developers.openai.com/api/docs/guides/custom-mcp-server): static credentials и CIMD — отдельные режимы; доступность миграции существующего приложения или отдельной CIMD connection здесь не подтверждена.
- [Официальный MCP Inspector](https://github.com/modelcontextprotocol/inspector/blob/main/clients/cli/README.md): локальный callback требует разрешённого redirect; текущая production-политика его отвергает.
- [Cloudflare OAuth API](https://github.com/cloudflare/workers-oauth-provider/blob/main/docs/authorization-server.md): granular revokeGrant/listUserGrants существуют как серверные helpers. Они не являются автоматически доступными HTTP/MCP admin-tools нашего приложения. Поведение сравнивалось с закреплённой1.3.0, а не переносилось из изменяющейся main-документации.

Не покупать тариф, не открывать сеть целиком, не создавать токены/приложения и не менять ACL ради формального PASS. Без указанных фактических испытаний Release остаётся HOLD.
