---
name: tauri-2-development
description: "Use when работа касается настольной версии Skala Slides на Tauri 2: папка src-tauri, tauri.conf.json, capabilities и permissions, Rust-код окна, запуск и остановка Python-сервера (sidecar), IPC, показ и пульт в WebView2. Также при симптомах: python.exe остался после закрытия, белое окно, window.open ничего не открывает, полный экран не на том мониторе, DLL load failed, not allowed by ACL."
---

# Настольная версия Skala Slides на Tauri 2

Tauri здесь тонкая оболочка: окно, запуск и остановка сервера, установка, обновление. Вся работа программы остаётся в `server/skala` и `web/src`, и версия в браузере через `start.bat` продолжает работать.

Факты о Tauri сверены 26.12.2026 с исходниками `tauri 2.13.1`, `wry 0.58.2`, `tauri-plugin-shell 2.6.0`. С другой версией проверьте их заново: Context7 (`/tauri-apps/tauri-docs`, `/websites/rs_tauri`) или исходники нужной метки. По памяти не пишите: эти места менялись в 2.12 и 2.13.

## До первой строки кода

1. **Переход решает владелец** (`AGENTS.md`, «Как менять архитектуру»). Работа идёт в отдельной ветке: `main` сразу уходит людям через `update.bat`.
2. **Версия 2.x, не 3.** На npm метка `next` и на crates.io самая новая версия уже `3.0.0-alpha`. Проверить: `npm view @tauri-apps/cli dist-tags`. Версии закрепить точно, `Cargo.lock` хранить в репозитории.
3. **Инструменты Windows:** Rust через [rustup](https://rustup.rs) с целью `x86_64-pc-windows-msvc`, MSVC Build Tools, WebView2. Проверка: `rustc -vV`. Нет Rust: попросите человека разрешить установку, сами не ставьте.
4. **Папка проекта лежит в OneDrive.** Сборку Rust уводите: `CARGO_TARGET_DIR=%USERPROFILE%\SkalaSlides\build\tauri-target`. `node_modules` живёт там же, как в `scripts/dev/web.sh`.
5. Лицензии новых пакетов: запись в `THIRD_PARTY_NOTICES.md`, это проверяет тест.

## Показ на проекторе проверяйте первым

Это сердце программы, и в WebView2 оно ведёт себя не так, как в Chrome. Сделайте пробное окно и убедитесь на двух настоящих мониторах, прежде чем строить остальное. Playwright второй экран не видит.

| Что использует программа (`web/src/ui/launch.ts`) | Что будет в Tauri без настройки | Что делать |
| --- | --- | --- |
| `window.open` для пульта и окна зала | ничего не откроется: без обработчика wry отклоняет новые окна | `on_new_window` → `NewWindowResponse::Create` |
| `requestFullscreen({ screen })` на проекторе | полный экран на **текущем** мониторе: указанный экран Tauri не передаёт | `set_fullscreen_on_monitor` из Rust |
| `getScreenDetails()`, разрешение `window-management` | решает WebView2 | `on_permission_request`: `PermissionKind::WindowManagement` → `Allow`, только для адреса своего сервера |
| `BroadcastChannel` и `localStorage` между окнами | работают, пока окна в одном профиле WebView2 | всем окнам одна `data_directory` и одинаковые аргументы браузера |
| перетаскивание слайдов и записей | на Windows не работает: Tauri забирает события себе | `dragDropEnabled: false` |
| скачивание PPTX и `.skala` | сохраняет WebView2 | проверить имя файла и папку, при нужде `on_download` |

Правило «показ начинается с одного щелчка» (`AGENTS.md`) остаётся в силе и здесь.

## Связь окна с сервером

- **Окно открывает адрес самого сервера**: `WebviewUrl::External("http://127.0.0.1:<порт>/")`. Не упаковывайте `web/dist` во фронтенд Tauri: `Guard` в `server/skala/app.py` ответит 403 на любую запись со страницы `http://tauri.localhost`.
- **Адрес всегда `127.0.0.1`, порт из 8765–8774.** Черновики и настройки пульта лежат в `localStorage`, а он привязан к адресу вместе с портом. На случайном порту они пропадут.
- **IPC этой странице не нужен.** Внешняя страница по умолчанию не может вызвать команды Rust, и это хорошо: не добавляйте `remote.urls`. Нужна новая возможность: сделайте её адресом API в сервере. Свою страницу Tauri заводите только для заставки и ошибки запуска, ей хватит `core:default`.
- **Запуск процесса из Rust не требует разрешений.** `shell:allow-execute` и `shell:allow-spawn` нужны только вызовам из JavaScript. Не выдавайте их.
- CSP из `tauri.conf.json` действует только на упакованные страницы. Программе её задаёт сервер.

## Запуск сервера

1. Опросить `GET http://127.0.0.1:8765…8774/api/status`. Ответ с `"app": "skala-slides"` и той же папкой `home`: программа уже работает (её открыли через `start.bat`). Подключиться и **при закрытии не останавливать**.
2. Иначе запустить `-X utf8 -m skala --no-browser` с `SKALA_STAY=1`. Без этой переменной сервер сам выключится через три часа без обращений, и окно останется пустым.
3. Ждать `/api/status` до 60 секунд и одновременно следить, не завершился ли процесс. Завершился с кодом 0: он нашёл уже работающую копию, подключайтесь к ней. С другим кодом: сразу показать ошибку по-русски и путь к `logs/skala.log`.
4. Порт сервер выбирает сам. Не подставляйте `SKALA_PORT`, чтобы «найти свободный»: он ищет вверх от него.
5. `tauri-plugin-single-instance` подключается первым из плагинов.

Два сервера на одной папке `SkalaSlides` портят порядок сохранений (`by`, `turn`). Второй не запускайте никогда.

## Остановка сервера

- **Обычное закрытие:** `POST /api/quit`, ждать до 5 секунд, затем завершить всё дерево процессов.
- **Окно упало или его сняли диспетчером:** `tauri-plugin-shell` в этом случае не поможет. Он останавливает детей только при обычном выходе, а его `set_process_group(true)` создаёт Job Object без флага закрытия, и процессы остаются работать. Нужен свой Job Object с `JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE`, назначенный сразу после запуска.
- **Сервер упал сам:** показать страницу с кнопками «Запустить снова» и «Открыть журнал». Перезапуск по кругу не делать.
- Перед обновлением порядок тот же, см. `secure-auto-updater`.

## Python внутри программы

`externalBin` принимает только одиночный файл с окончанием `-x86_64-pc-windows-msvc.exe`. Наш сервер собирается папкой, поэтому он едет через `bundle.resources`, а путь даёт `app.path().resolve(…, BaseDirectory::Resource)`. Как собирать: `windows-packaging-release`.

При разработке берите Python из `%USERPROFILE%\SkalaSlides\venv`: упаковывать каждый раз не нужно.

## Если не загружается DLL или движок

| Что видно | Где искать |
| --- | --- |
| `DLL load failed while importing onnxruntime_pybind11_state` | нет VC++ Runtime или он старше 14.44: `(Get-Item $env:SystemRoot\System32\msvcp140.dll).VersionInfo.FileVersion` |
| распознавание есть, но медленное | `/api/status` → `asr.device`. `cpu` при живой видеокарте: не найдены DLL NVIDIA. `_add_cuda_dlls()` ищет их в `sys.prefix\Lib\site-packages\nvidia`, в упакованной программе этой папки нет |
| какой именно DLL не хватает | `dumpbin /dependents файл.pyd` из командной строки Build Tools; Process Monitor, результат `NAME NOT FOUND` |
| код `0xC0000135` | библиотека не найдена |
| код `0xC000007B` | смешаны 32 и 64 бита |
| белое окно | сервер не готов или ответил 403: `logs/skala.log`, затем открыть тот же адрес в Edge |

Процессор обязан работать всегда: любая ошибка видеокарты приводит к запасному пути, а не к сообщению об ошибке (`Engine.devices`).

## Перед словом «готово»

- [ ] Закрыли окно, сняли оболочку диспетчером задач, выключили через «Завершить работу»: во всех трёх случаях процесса сервера нет.
- [ ] Второй запуск показывает уже открытое окно.
- [ ] Порт 8765 занят чужой программой: окно открылось на следующем.
- [ ] Программа уже открыта через `start.bat`: второго сервера нет, закрытие окна её не закрыло.
- [ ] Показ, пульт, полный экран и часы проверены руками на двух мониторах.
- [ ] Путь с пробелом и русскими буквами, выключенный интернет.
- [ ] `pytest`, `web.sh test`, `check`, `lint`, `e2e` проходят как раньше: версия в браузере цела.

## Официальные источники

- [Внешние программы (sidecar)](https://v2.tauri.app/develop/sidecar/) и [ресурсы](https://v2.tauri.app/develop/resources/)
- [Capabilities](https://v2.tauri.app/security/capabilities/) и [CSP](https://v2.tauri.app/security/csp/)
- [Что поставить на Windows](https://v2.tauri.app/start/prerequisites/)
- [API окна в Rust](https://docs.rs/tauri/latest/tauri/webview/struct.WebviewWindowBuilder.html)
- [Плагин shell](https://v2.tauri.app/plugin/shell/) и [single-instance](https://v2.tauri.app/plugin/single-instance/)
- [Разрешения WebView2](https://learn.microsoft.com/microsoft-edge/webview2/reference/win32/icorewebview2permissionrequestedeventargs)
