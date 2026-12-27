---
name: tauri-2-development
description: Use when работа касается окна Skala Slides для Windows на Tauri 2: папка desktop/app или desktop/launcher, tauri.conf.json, capabilities, Rust-код окна, запуск и остановка Python-сервера, команды между страницей и окном (web/src/state/desktop.ts), показ и пульт в WebView2. Также при симптомах: skala-server.exe остался после закрытия, белое окно, window.open ничего не открывает, полный экран не на том мониторе, not allowed by ACL, команда из страницы не доходит до окна.
---

# Окно Skala Slides на Tauri 2

Tauri здесь тонкая оболочка: окно, запуск и остановка сервера, показ на проекторе, обновление. Вся работа программы остаётся в `server/skala` и `web/src`, а версия в браузере через `start.bat` продолжает работать. Как всё устроено и почему: [docs/desktop.md](../../../docs/desktop.md).

Проверено 27.12.2026 на Windows 11 с двумя мониторами: `tauri 2.13.1`, `wry 0.58.2`, WebView2 159. С другой версией проверьте заново: Context7 (`/tauri-apps/tauri-docs`) или исходники в `~/.cargo/registry`. По памяти не пишите.

## Где что лежит

| Файл в `desktop/app/src` | За что отвечает |
| --- | --- |
| `main.rs` | команды, запуск, закрытие, слежение за сервером |
| `server.rs` | найти копию в браузере, запустить `skala-server.exe`, остановить |
| `window.rs` `hall.rs` | главное окно; экран зала на проекторе |
| `trouble.rs` | почему не запустилось, простыми словами |
| `updates.rs` | обновления и история, см. навык `secure-auto-updater` |
| `save.rs` `settings.rs` `taskbar.rs` | «Сохранить как», настройки окна, закрепление на панели задач |

Страница узнаёт окно по `window.__TAURI__`; всё общение в `web/src/state/desktop.ts`, в браузере там `null`.

## Добавить команду

Три места, пропуск любого даёт `not allowed by ACL`:

1. функция с `#[tauri::command]` в `main.rs` и её имя в `generate_handler!`;
2. имя в `COMMANDS` файла `build.rs`;
3. `allow-имя-через-дефис` в `capabilities/program.json`. Для экрана зала отдельный список, `hall.json`.

Команда, которая создаёт окно или ждёт, должна быть `async`: обычная выполняется в главном потоке и повесит программу. Не принимайте от страницы пути и адреса, только имена из известного списка: см. `open_folder` и `open_hall`.

## Что в WebView2 не так, как в Chrome

| Что | Как на самом деле | Что сделано |
| --- | --- | --- |
| `window.open` | wry отклоняет | зал открывает команда `open_hall` |
| `window.close()` | страница исчезает, а окно остаётся | команда `close_hall` |
| `requestFullscreen({ screen })` | полный экран на том мониторе, где окно | `set_fullscreen_on_monitor`, точка в середине экрана |
| `requestFullscreen()` | работает на текущем мониторе | так идёт показ на одном экране |
| клавиши браузера (F5, Ctrl+P, F12) | срабатывают раньше страницы | `browser_accelerator_keys(false)`: страница их по-прежнему получает |
| масштаб Ctrl+«+» | вместе с ними отключается | свои клавиши и команда `zoom` |
| перетаскивание | события забирает Tauri | `disable_drag_drop_handler()` |
| `BroadcastChannel`, `localStorage` | общие только у окон с одной `data_directory` | `window::common` |
| скачивание через `a.download` | ложится в «Загрузки» молча | `save_file` с окном Windows |
| запуск окна | WebView2 сам обращается к серверу Microsoft | `--disable-background-networking` в `SWITCHES`; следит `check.mjs` |
| `additional_browser_args` | заменяет ключи, которые ставит сам wry, а не добавляет к ним | в `SWITCHES` переписаны и они: сменили версию wry, сверьте |
| другие ключи на той же `data_directory` | окно не создаётся, `0x8007139F`, пока жив прежний браузер, в том числе чужого процесса | окно ждёт (`BUSY`), уходящая версия закрывается последней (`window::end`) |

**Связь через IPC идёт запросом на `http://ipc.localhost`.** Политика страницы обязана его разрешать, иначе Tauri молча переходит на медленный путь и пишет ошибку в консоль. Сервер добавляет `connect-src`, когда его запустило окно (`SKALA_SHELL=1`, `app.py`).

## Запуск и остановка

- Окно открывает адрес сервера, а не упакованный `web/dist`: иначе `Guard` в `app.py` ответит 403 на любую запись. Порт из 8765–8774: к нему привязаны черновики в `localStorage`.
- Сначала страница запуска, потом `location.replace`: обычный переход вернул бы «назад» на неё.
- `SKALA_STAY=1` обязателен: без него сервер выключится через три часа без обращений.
- Второй сервер на той же папке данных не запускать никогда. Копию в браузере окно закрывает только с согласия человека.
- Сервер в Job Object с `KILL_ON_JOB_CLOSE` (`core/src/win.rs`): умирает вместе с окном, даже если его сняли диспетчером. `tauri-plugin-shell` так не умеет.
- Закрытие: страница сохраняет правки (`leaving.ts`), отвечает `closing`, потом `quit`. Молчит две секунды: окно закрывается само.
- Ошибка в `setup` у Tauri: это паника без объяснений, а о пропавшем WebView2 он сам говорит по-английски. Поэтому папку данных и WebView2 `check_ground` в `main.rs` проверяет до создания окна.
- Подсоединение к закрытому порту в Windows занимает две секунды: ставьте короткий предел, как в `server.rs`.

## Проверить руками и скриптом

`node desktop/check.mjs <папка установки> <запись> kk` проходит главное в настоящем окне. Он управляет им через отладочный порт: `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9333`. От имени администратора WebView2 эту переменную не слушает, поэтому `desktop/port.mjs` пишет то же и в реестр. Playwright не годится: подменяет полный экран.

Для своей копии задавайте `SKALA_HOME`: тогда у окна свой профиль и оно не покажет вместо себя настоящую программу. Запуск из исходников: `cargo run -p skala-app` в папке `desktop`, сервер он возьмёт из `SkalaSlides\venv`.

Диспетчером снимайте не раньше чем через 6 секунд после запуска: до этого запускатель считает падение поломкой версии и показывает сообщение.

## Перед словом «готово»

- [ ] `cargo test --workspace`, `cargo clippy --workspace --all-targets -- -D warnings`, `cargo fmt --all --check` в папке `desktop`.
- [ ] `check.mjs` на собранной установке, с записью.
- [ ] Показ на двух настоящих мониторах: зал во весь экран, клавиши у пульта, `Esc` закрывает.
- [ ] Программа уже открыта через `start.bat`; порт 8765 занят чужой программой; путь с пробелом и русскими буквами.
- [ ] Версия в браузере цела: `pytest`, `web.sh test`, `check`, `lint`, `e2e`.

## Официальные источники

- [Capabilities](https://v2.tauri.app/security/capabilities/), [вызов Rust со страницы](https://v2.tauri.app/develop/calling-rust/)
- [API окна в Rust](https://docs.rs/tauri/latest/tauri/webview/struct.WebviewWindowBuilder.html)
- [single-instance](https://v2.tauri.app/plugin/single-instance/)
- [Отладочные ключи WebView2](https://learn.microsoft.com/microsoft-edge/webview2/concepts/webview-features-flags)
