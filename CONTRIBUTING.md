# Как помочь проекту

Спасибо, что заглянули. Помогать можно и без программирования.

<a href="https://github.com/ElPsy77/skala-slides" title="Skala Slides на GitHub"><img src="docs/images/github.svg" width="20" height="20" alt="Репозиторий Skala Slides на GitHub"></a> Создатель проекта — [ElPsy77](https://github.com/ElPsy77)

## Без программирования

- **Сообщите об ошибке** или предложите идею на странице [Issues](https://github.com/ElPsy77/skala-slides/issues/new/choose).
- **Попробуйте программу там, где её ещё не проверяли:** Windows 10, домашние компьютеры с macOS и Linux, слабые компьютеры. Напишите, что получилось.
- **Перечитайте README глазами новичка** и скажите, на каком шаге стало непонятно.

Не прикладывайте записи песен и тексты чужих песен: это публичная страница.

## С кодом

1. Прочитайте [AGENTS.md](AGENTS.md): что нельзя сломать, какие правила и команды действуют. Он написан для ИИ-агентов, но людям подходит так же. Как части работают вместе, видно на [схемах](docs/architecture.md), а что уже задумано, в [плане](docs/ROADMAP.md).
2. О большой правке сначала договоритесь в Issues, чтобы не сделать лишнего.
3. Поставьте программу файлом `install.bat` (или `bash install.sh`). Для интерфейса нужен [Node.js](https://nodejs.org) 24 и Git Bash, он ставится вместе с [Git для Windows](https://git-scm.com).
4. Поставьте средства проверки:

```powershell
& "$env:USERPROFILE\SkalaSlides\venv\Scripts\python.exe" -m pip install -r server\requirements-dev.txt
```

5. Сделайте правку, начав с теста, который без неё не проходит.
6. Проверьте. Первая команда проверяет сервер, вторая порядок в коде, остальные интерфейс:

```powershell
cd server; & "$env:USERPROFILE\SkalaSlides\venv\Scripts\python.exe" -B -X utf8 -m pytest
```

```powershell
& "$env:USERPROFILE\SkalaSlides\venv\Scripts\ruff.exe" check --no-cache
```

```powershell
bash scripts/dev/web.sh test; bash scripts/dev/web.sh check; bash scripts/dev/web.sh lint
```

7. Менялся `web/src`: пересоберите интерфейс и прогоните главный сценарий в Chrome.

```powershell
bash scripts/dev/web.sh build; bash scripts/dev/web.sh e2e
```

8. Меняли окно для Windows (папка `desktop`): нужен [Rust](https://rustup.rs), нужную версию он возьмёт сам. Как собрать и проверить целиком, написано в [docs/desktop.md](docs/desktop.md).

```powershell
cd desktop; cargo test --workspace; cargo clippy --workspace --all-targets -- -D warnings; cargo fmt --all --check
```

9. Откройте Pull Request. Те же проверки GitHub запустит сам.

Присылая правку, вы соглашаетесь, что она выходит под [лицензией проекта](LICENSE).
