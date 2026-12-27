---
name: windows-packaging-release
description: Use when Skala Slides собирают в программу или установщик для Windows или готовят выпуск: desktop/build.py, PyInstaller, skala-server.spec, NSIS, setup.nsi, Skala-Setup-x64.exe, упаковка ONNX Runtime, PyAV и DLL, библиотеки NVIDIA, лицензии внутри программы, SmartScreen, подпись кода, .github/workflows/desktop.yml, GitHub Releases, номер версии, каналы Stable и Beta. Также при ошибках: PackageNotFoundError onnx-asr, DLL load failed, «Интерфейс не собран», check_server.py ответил ПЛОХО, видеокарта не используется.
---

# Сборка и выпуск Skala Slides для Windows

Проверено 27.12.2026 настоящей сборкой: PyInstaller 6.22.3, Python 3.12, `onnxruntime 1.32.0`, `av 19.1.0`, NSIS 3.11. Команды по порядку, ключ подписи и выпуск: [docs/desktop.md](../../../docs/desktop.md).

`install.bat` остаётся: установщик его дополняет, а не заменяет. Выпуск для всех и ключ подписи решает владелец.

## Что внутри

| Часть | В установщике? | Почему |
| --- | --- | --- |
| окно, запускатель, сервер с Python, движок для процессора, `web/dist` | да | 205 МБ, архив обновления около 85 МБ |
| модель | нет | 0,9 ГБ; её качает `supplies.py` из окна, с докачкой и SHA-256 |
| библиотеки NVIDIA | нет | раздавать нельзя; `gpu.py` берёт их из прежнего `venv` или с PyPI по просьбе человека |
| x264, x265 | нет | GPL; вместо них пустышка `desktop/silent` |

Лицензии собирает `desktop/licenses.py` из самих пакетов. Новая чужая часть: строка в `THIRD_PARTY_NOTICES.md`.

## Ловушки сборки сервера

| Ловушка | Что происходит | Как сделано |
| --- | --- | --- |
| `/api/status` отвечает `ready: true` | это проверка файлов, а не распознавания | верьте только `check_server.py` с записью |
| нет `collect_data_files` и `copy_metadata` для `onnx-asr` | `PackageNotFoundError` при первой песне | в `skala-server.spec` |
| `msvcp140.dll` из чужой программы | PyInstaller берёт первую из PATH, с Java это 14.40, а нужна 14.44. Рядом с самим Python лежит `vcruntime140.dll` 14.42 | `build.py` чистит PATH и ставит папку Python последней, `check_server.py` смотрит версию |
| `web/dist` | `config.py` ищет его рядом с exe, а не в `_internal` | копирует spec |
| обновили пакет av | FFmpeg может попросить у x264 или x265 новую функцию, и av не загрузится | `check_server.py` назовёт её, добавьте в `desktop/silent` |
| `/S` из Git Bash | он превращает `/S` в `S:/`: вместо тихого удаления открывается окно с галочками, и без `SKALA_HOME` оно работает с настоящими презентациями | установку и удаление пробовать из PowerShell или Python и всегда с `SKALA_HOME` на пробную папку |
| `onnxruntime` и `onnxruntime-gpu` | один и тот же модуль | `gpu.use` подменяет встроенный до первого `import`, поэтому вызывается один раз, из `Engine.devices` |
| подняли версию `onnxruntime-gpu` или библиотек NVIDIA | у людей ускорение придётся докачать, до этого песни слушает процессор | размеры и суммы в `gpu.py`, версии сверяет тест |
| сменили версию Python | движок для видеокарты подходит только к своей | добавьте файл в `_ENGINES` в `gpu.py` |
| cargo не из папки `desktop` | берёт не ту версию Rust | `rust-toolchain.toml` читается по текущей папке |

## Установщик

Сценарий свой, `desktop/installer/setup.nsi`: установщик Tauri пишет файлы поверх, а нам нужны папки версий.

- Ставит в `%LOCALAPPDATA%\Programs\Skala`, без администратора. Папка версии появляется переименованием, целой.
- Перед копированием зовёт `Skala.exe --close`: программа сохраняет правки и закрывается сама.
- `Skala.exe --installed <номер>` записывает рабочую версию и создаёт ярлык с именем программы для панели задач: NSIS так не умеет.
- Удаление убирает только папки версий и свои файлы. Модель, настройки и копии удаляются только по галочкам, презентации никогда.
- Копии уходят в корзину через `Skala.exe --recycle <папки>`. NSIS сам этого не умеет, а `SHFileOperation` при полной корзине молча стёрла бы их навсегда.
- Тихо: `/S`, папка `/D=путь` последним параметром и без кавычек.

## Номер и каналы

Номер один на `__init__.py`, `package.json`, `package-lock.json`, `Cargo.toml`: сверяет `test_version.py`. Пробный номер `1.2.1-beta.57` назначает `release.py`: он старше последней обычной и моложе следующей. Описание берётся из `CHANGELOG.md`, его увидят люди в окне обновления.

## GitHub Actions

`desktop.yml` запускается после успешной «Проверки» в `main`, вручную и из ветки `desktop`. Публикует только задание `release`: у него ключ, права на запись и окружение `release`. Список версий обновляется последним. Чужие actions закреплены полным SHA.

Задание «Обновление и возврат» собирает версии с пробным ключом и проходит `desktop/trial`. Без него выпуск не начнётся.

«На GitHub работает» не значит «работает у людей»: там уже есть Python, Visual Studio и VC++, а программа идёт от имени администратора.

## Подпись Windows

Её нет, и SmartScreen предупреждает, а «Интеллектуальное управление приложениями» не пускает совсем. Подпись обновлений этого не заменяет.

- [SignPath Foundation](https://signpath.org/apply): бесплатно для открытых проектов, заявку подаёт владелец.
- [Azure Artifact Signing](https://learn.microsoft.com/azure/artifact-signing/overview) и сертификаты платные: по условию 1 в `AGENTS.md` как решение не предлагать.

## Перед словом «готово»

- [ ] `check_server.py` с записью: «Всё в порядке».
- [ ] `check_setup.py` на том самом файле, который уходит людям.
- [ ] Чистая Windows 11 без Python и VC++, имя пользователя русское: установка → модель → песня → PPTX → показ → обновление → удаление.
- [ ] Рядом со старой копией: презентации общие, модель не скачивается второй раз.
- [ ] `update.bat` прежней версии проходит.

## Официальные источники

- PyInstaller: [spec-файлы](https://pyinstaller.org/en/stable/spec-files.html)
- [NSIS](https://nsis.sourceforge.io/Docs/), [параметры командной строки](https://nsis.sourceforge.io/Docs/Chapter3.html)
- Microsoft: [VC++ Runtime](https://learn.microsoft.com/cpp/windows/latest-supported-vc-redist)
- GitHub: [безопасность Actions](https://docs.github.com/actions/reference/security/secure-use), [выпуски](https://docs.github.com/repositories/releasing-projects-on-github/about-releases)
