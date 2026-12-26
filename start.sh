#!/usr/bin/env bash
# Запуск программы на Linux и macOS. Если она уже открыта, просто покажет её окно в браузере.
set -euo pipefail
root="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
data="${SKALA_HOME:-$HOME/SkalaSlides}"
export SKALA_HOME="$data" PYTHONPYCACHEPREFIX="$data/cache/pyc"
own="$data/venv/bin/python"
log="$data/logs/start.log"

"$own" -c 'pass' 2>/dev/null || bash "$root/install.sh"
mkdir -p "$data/logs"
rm -f "$data/address.txt"
cd "$root/server"
nohup "$own" -X utf8 -m skala "$@" >"$log" 2>&1 &
pid=$!

for _ in $(seq 90); do
  if [ -s "$data/address.txt" ]; then
    printf '\n  Программа открыта в браузере: %s\n  Если браузер не открылся, введите этот адрес сами.\n\n' "$(cat "$data/address.txt")"
    exit 0
  fi
  kill -0 "$pid" 2>/dev/null || break
  sleep 0.5
done
printf '\n  Программа не запустилась. Попробуйте bash install.sh, он починит недостающее.\n  Журнал: %s\n\n' "$log" >&2
tail -n 5 "$log" >&2 || true
exit 1
