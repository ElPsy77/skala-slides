#!/usr/bin/env bash
# Установка для Linux и macOS: своё окружение Python, библиотеки и модели распознавания.
# Всё складывается в папку ~/SkalaSlides. Повторный запуск безопасен: чинит недостающее, презентации не трогает.
set -euo pipefail
root="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
data="${SKALA_HOME:-$HOME/SkalaSlides}"
export SKALA_HOME="$data" PYTHONPYCACHEPREFIX="$data/cache/pyc" PYTHONUTF8=1
own="$data/venv/bin/python"

say() { printf '  %s\n' "$*"; }
fail() { printf '\n  %s\n\n' "$*" >&2; exit 1; }

case "$(uname -s)-$(uname -m)" in
  Darwin-x86_64) fail 'Для Mac с процессором Intel нет готового движка распознавания. Нужен Mac с процессором Apple (M1 и новее).' ;;
esac

find_python() {
  local p
  for p in python3.14 python3.13 python3.12 python3; do
    if command -v "$p" >/dev/null && "$p" -c 'import sys; sys.exit(not (3, 12) <= sys.version_info[:2] <= (3, 14))' 2>/dev/null; then
      echo "$p"
      return
    fi
  done
  return 1
}

echo
say 'Скала: установка'
say "Программа и ваши песни будут лежать в папке $data"
echo
if ! "$own" -c 'pass' 2>/dev/null; then
  python="$(find_python)" || fail 'Нужен Python 3.12, 3.13 или 3.14. Для macOS его можно скачать с https://www.python.org/downloads/, в Ubuntu и Debian: sudo apt install python3 python3-venv'
  mkdir -p "$data"
  say 'Готовлю место для программы…'
  "$python" -m venv --clear "$data/venv" || fail 'Не удалось подготовить окружение Python. В Ubuntu и Debian нужен ещё один пакет: sudo apt install python3-venv'
fi

say 'Скачиваю библиотеки, около 100 МБ…'
"$own" -m pip install --disable-pip-version-check --no-input --quiet --only-binary=:all: \
  -r "$root/server/requirements.txt" -r "$root/server/requirements-cpu.txt" || fail 'Библиотеки не установились. Проверьте интернет и запустите установку ещё раз.'

say 'Скачиваю модель распознавания. Это один раз, потом интернет не нужен.'
cd "$root/server"
"$own" -X utf8 -m skala.setup || fail 'Установка не закончена. Запустите её ещё раз, она продолжит с того же места.'
echo
say 'Всё готово. Откройте программу командой: bash start.sh'
echo
