#!/usr/bin/env bash
# Обновление на Linux и macOS. Презентации, записи и модели лежат отдельно, в ~/SkalaSlides, и не меняются.
# Первым параметром можно передать другой адрес архива: это нужно для проверки самого обновления.
set -euo pipefail
root="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
data="${SKALA_HOME:-$HOME/SkalaSlides}"
from="${1:-https://github.com/ElPsy77/skala-slides/archive/refs/heads/main.tar.gz}"
port="${SKALA_PORT:-8765}"

say() { printf '  %s\n' "$*"; }
fail() { printf '\n  %s\n\n' "$*" >&2; exit 1; }
version() { sed -n 's/^__version__ = "\(.*\)"/\1/p' "$root/server/skala/__init__.py"; }

# Всё тело в функции: bash дочитывает файл до конца, прежде чем начать, и замена файла на ходу ему не помешает.
main() {
  echo
  say "Скала: обновление. Сейчас стоит версия $(version). Презентации обновление не трогает."
  local status
  status="$(curl -fsS -m 2 "http://127.0.0.1:$port/api/status" 2>/dev/null || true)"
  if [[ "$status" == *skala-slides* ]]; then
    say 'Программа открыта, закрываю её. Презентации сохранены.'
    curl -fsS -X POST "http://127.0.0.1:$port/api/quit" >/dev/null || true
    sleep 3
  fi

  if [ -d "$root/.git" ]; then
    [ -z "$(git -C "$root" status --porcelain)" ] || fail 'В папке программы есть файлы, которые вы меняли. Чтобы их не затереть, обновление остановлено: сохраните изменения в git.'
    git -C "$root" pull --ff-only || fail 'Git не смог получить новую версию. Проверьте интернет.'
  else
    local temp
    temp="$(mktemp -d)"
    say 'Скачиваю новую версию…'
    curl -fsSL "$from" | tar -xz -C "$temp" || { rm -rf "$temp"; fail 'Не удалось скачать новую версию. Проверьте интернет.'; }
    local new
    new="$(find "$temp" -mindepth 1 -maxdepth 1 -type d | head -n 1)"
    [ -f "$new/server/skala/launcher.py" ] || { rm -rf "$temp"; fail 'В архиве не оказалось программы. Ничего не изменено.'; }
    # Собранный интерфейс меняется целиком: у его файлов каждый раз новые имена.
    rm -rf "$root/web/dist"
    cp -R "$new/." "$root/"
    rm -rf "$temp"
  fi

  SKALA_HOME="$data" bash "$root/install.sh"
  say "Теперь стоит версия $(version)."
  exit 0
}
main
