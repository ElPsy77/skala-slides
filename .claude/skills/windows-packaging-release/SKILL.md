---
name: windows-packaging-release
description: "Use when Skala Slides собирают в установщик или готовят выпуск для Windows: PyInstaller, onedir, .spec, NSIS, MSI, setup.exe, упаковка ONNX Runtime, PyAV и DLL, VC++ Runtime, WebView2, SmartScreen, подпись кода, GitHub Actions, GitHub Releases, номер версии, каналы stable и beta, установка и удаление программы. Также при ошибках: PackageNotFoundError onnx-asr, DLL load failed, «Интерфейс не собран», Error opening file for writing."
---

# Установщик и выпуск для Windows

Проверено 26.12.2026 настоящей сборкой: PyInstaller 6.22.3, hooks-contrib 2026.11, Python 3.12, `onnxruntime 1.32.0`, `av 19.1.0`. Правила установщика сверены с шаблоном `tauri-bundler 2.11.1`, самим установщиком не проверялись.

Сейчас люди ставят программу через `install.bat`. Этот путь остаётся: установщик его дополняет, а не заменяет. Новый способ установки, подпись и публикацию выпуска решает владелец.

## Что едет в установщике

| Часть | В установщик? | Почему |
| --- | --- | --- |
| Сервер, Python, движок для процессора, `web/dist` | да | 212 МБ, в сжатом виде 88 МБ |
| Модели распознавания | нет | 0,9 ГБ, для видеокарты ещё 1,6 ГБ. Их качает `skala.setup` с проверкой SHA-256 и докачкой. Сейчас это умеет только консоль, для окна нужен экран загрузки |
| Библиотеки NVIDIA | нет | раздавать их со своей сборкой нельзя (`THIRD_PARTY_NOTICES.md`), и это ещё 1,6 ГБ |
| Модель отделения голоса | нет | условия её лицензии не названы |

Пределы: NSIS и файл в GitHub Releases не больше 2 ГБ каждый.

**Лицензии меняются вместе со способом доставки.** Пока библиотеки ставит pip на компьютере человека, раздаёт их PyPI. С установщиком раздаёт их владелец. В пакете `av` лежат FFmpeg, x264 и x265 под LGPL и GPL: нужны тексты лицензий и исходники, либо своя сборка FFmpeg без x264 и x265 (программа звук только читает). Скажите об этом владельцу до первой публикации. `LICENSE` и `THIRD_PARTY_NOTICES.md` кладите внутрь всегда.

## Сборка сервера

PyInstaller, **папкой** (onedir). Одиночный файл каждый раз распаковывается во временную папку и работает двумя процессами: остановить нужно оба.

Проверенный `packaging/skala-server.spec`, рядом `skala_server.py` из двух строк: `from skala.launcher import main` и `main()`.

```python
import shutil
from pathlib import Path
from PyInstaller.utils.hooks import collect_data_files, copy_metadata

root = Path(SPECPATH).parent
server = root / "server"
a = Analysis(
    ["skala_server.py"],
    pathex=[str(server)],
    datas=[
        (str(server / "skala" / "resources"), "skala/resources"),
        *collect_data_files("onnx_asr"),  # без них нет разбора звука
        *copy_metadata("onnx-asr"),  # без них распознавание падает, хотя статус говорит «готово»
    ],
    excludes=["tkinter"],
)
exe = EXE(PYZ(a.pure), a.scripts, exclude_binaries=True, name="skala-server", console=False)
COLLECT(exe, a.binaries, a.datas, name="skala-server")
# config.py ищет интерфейс на две папки выше себя, то есть рядом с exe, а не внутри _internal
shutil.copytree(root / "web" / "dist", Path(DISTPATH) / "skala-server" / "web" / "dist")
```

Собирайте с чистым PATH, а результат держите вне OneDrive:

```powershell
$env:PATH = "$venv\Scripts;$env:SystemRoot\System32;$env:SystemRoot"
python -m PyInstaller --noconfirm --distpath "$env:USERPROFILE\SkalaSlides\build\dist" --workpath "$env:USERPROFILE\SkalaSlides\build\pyi" packaging\skala-server.spec
```

Сразу после сборки, с любой короткой записью песни:

```powershell
python .claude\skills\windows-packaging-release\check_frozen.py "$env:USERPROFILE\SkalaSlides\build\dist\skala-server" песня.mp3
```

| Ловушка | Что происходит |
| --- | --- |
| `/api/status` отвечает `ready: true` | это проверка файлов, а не распознавания. Верьте только распознанной записи |
| `msvcp140.dll` из чужой программы | PyInstaller берёт первую из PATH. С установленной Java в сборку попала 14.40, а нужна 14.44 или новее. На серверах GitHub Java тоже стоит |
| `_add_cuda_dlls()` в `asr/engine.py` | ищет `Lib\site-packages\nvidia`. В сборке этой папки нет, видеокарта молча не используется |
| `onnxruntime` и `onnxruntime-gpu` | это один и тот же модуль, вместе их не ставят |

## VC++ Runtime

Без него движок не загружается, а на новых компьютерах его бывает нет. PyInstaller с чистым PATH кладёт свежие `msvcp140*.dll` и `vcruntime140*.dll` рядом с сервером. Этого достаточно, и права администратора не нужны. Обратная сторона: такие копии не обновляет Windows, поэтому их версию проверяют при каждом выпуске. Запасной путь: `vc_redist.x64.exe`, но он просит администратора.

## Установщик

NSIS, а не MSI: ставится без прав администратора, и с ним работает обновление. Настройки `bundle.windows`:

| Настройка | Значение |
| --- | --- |
| `targets` | `["nsis"]` |
| `nsis.installMode` | `currentUser`, программа ложится в `%LOCALAPPDATA%\<productName>` |
| `nsis.languages` | `["Russian"]` |
| `webviewInstallMode` | `embedBootstrapper`. В Windows 11 WebView2 уже есть, без интернета ставит только `offlineInstaller`, это плюс 127 МБ |
| `allowDowngrades` | `true`: без этого не сработает откат |
| `nsis.installerHooks` | файл с двумя крючками ниже |

Установщик закрывает только главный exe. **О сервере он не знает**, а файлы работающего сервера заняты. Поэтому в `NSIS_HOOK_PREINSTALL` и `NSIS_HOOK_PREUNINSTALL`:

1. остановить именно наш `skala-server.exe` из папки установки, а не все процессы с таким именем;
2. удалить старую папку сервера: установщик переписывает файлы поверх, и лишние от прошлой версии остаются.

**Данные людей.** Установщик удаляет свои файлы и, если человек поставил галочку, `%APPDATA%\<identifier>` и `%LOCALAPPDATA%\<identifier>`. Папку `%USERPROFILE%\SkalaSlides` не трогает ни установка, ни обновление, ни удаление. Напишите человеку, где она лежит.

## Те, у кого программа уже стоит

- Старая копия и установленная работают с одной папкой данных. Вторая обязана найти уже запущенный сервер, а не поднимать свой.
- `update.bat` у них продолжает брать `main`. Имена из раздела «Обратная совместимость» в `AGENTS.md` остаются.
- Старое окружение `SkalaSlides\venv` (до 2 ГБ) без вопроса не удалять.

## Версии и каналы

- Главный номер в `server/skala/__init__.py`. `web/package.json`, `tauri.conf.json` и `Cargo.toml` обязаны совпадать: добавьте тест.
- Метка `vX.Y.Z` для всех, `vX.Y.Z-beta.N` для пробных. Пробный выпуск помечайте pre-release: адрес `/releases/latest` такие пропускает.
- Описание выпуска берётся из `CHANGELOG.md`, простыми словами.

## GitHub Actions

Отдельный файл, запуск по метке и вручную, не на каждую отправку. Порядок:

1. тесты, линтеры, `npm run fresh`;
2. сборка сервера с чистым PATH, `check_frozen.py` на записи гимна (как её взять, видно в `install.yml`);
3. установщик;
4. тихая установка `/S`, запуск, `/api/status`, удаление; презентации на месте;
5. `SHA256SUMS` и подтверждение происхождения [`actions/attest`](https://github.com/actions/attest);
6. **черновик** выпуска. Публикует владелец.

Права: `contents: write`, `id-token: write`, `attestations: write` только у последнего задания. Чужие actions закрепляйте полным SHA коммита. Ключи доступны только заданию выпуска, через environment с подтверждением владельца.

«На GitHub работает» не значит «работает у людей»: там уже есть Python, Java, Visual Studio и VC++.

## Подпись Windows

Без подписи SmartScreen пугает, а Smart App Control в Windows 11 не даст запустить совсем. Подпись обновлений Tauri этого не заменяет.

- [SignPath Foundation](https://signpath.org/apply): бесплатно для открытых проектов, нужна заявка владельца.
- [Azure Artifact Signing](https://learn.microsoft.com/azure/artifact-signing/overview) и обычные сертификаты платные. По условию 1 в `AGENTS.md` без владельца не предлагать как решение.
- Дорогой EV-сертификат мгновенного доверия больше [не даёт](https://learn.microsoft.com/windows/apps/package-and-deploy/smartscreen-reputation).

## Перед словом «готово»

- [ ] `check_frozen.py` ответил «Всё в порядке» на том самом файле, который уходит людям.
- [ ] [Windows Sandbox](https://learn.microsoft.com/windows/security/application-security/application-isolation/windows-sandbox/) или чистая виртуальная машина: нет Python и VC++, имя пользователя русское.
- [ ] Установка → загрузка модели → распознавание → PPTX → показ → обновление → удаление. Презентации на месте.
- [ ] То же без интернета после первой загрузки модели.
- [ ] Старая копия через `start.bat` рядом с новой.
- [ ] Обновление старой копии через `update.bat` не сломалось.

## Официальные источники

- PyInstaller: [spec-файлы](https://pyinstaller.org/en/stable/spec-files.html), [как это работает](https://pyinstaller.org/en/stable/operating-mode.html)
- Tauri: [установщик](https://v2.tauri.app/distribute/windows-installer/), [подпись](https://v2.tauri.app/distribute/sign/windows/), [сборка на GitHub](https://v2.tauri.app/distribute/pipelines/github/)
- Microsoft: [VC++ Runtime](https://learn.microsoft.com/cpp/windows/latest-supported-vc-redist), [способы его доставки](https://learn.microsoft.com/cpp/windows/choosing-a-deployment-method)
- GitHub: [безопасность Actions](https://docs.github.com/actions/reference/security/secure-use), [выпуски](https://docs.github.com/repositories/releasing-projects-on-github/about-releases)

Обновление и откат: `secure-auto-updater`. Окно и запуск сервера: `tauri-2-development`.
