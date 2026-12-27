#!/usr/bin/env bash
# Для разработчика: проверка и сборка интерфейса. node_modules живут вне папки программы, чтобы не попасть в OneDrive.
#   bash scripts/dev/web.sh test [файлы] | check | lint | build | fresh | e2e [запись песни [язык]]
set -e
root="$(cd "$(dirname "$0")/../.." && pwd)"
work="$HOME/SkalaSlides/build/web"
song="$([ "${1:-}" = e2e ] && [ -n "${2:-}" ] && realpath "$2" || true)"
mkdir -p "$work"
rm -rf "$work/src" "$work/e2e" && cp -R "$root/web/src" "$root/web/e2e" "$work/"
cp "$root"/web/{package.json,package-lock.json,tsconfig.json,vite.config.ts,index.html,fresh.mjs,.oxlintrc.json} "$work/"
cd "$work"
if [ ! -d node_modules ] || ! cmp -s package.json .installed; then
  # npm ci отказывается, если package.json новее package-lock.json: тогда обновляем и его
  npm ci --no-audit --no-fund --loglevel=silent || npm install --no-audit --no-fund --loglevel=error
  cp package.json .installed
  cp package-lock.json "$root/web/package-lock.json"
fi
SKALA_WEB_OUT="$(cygpath -m "$root" 2>/dev/null || echo "$root")/web/dist"
export SKALA_WEB_OUT
case "${1:-}" in
  test) shift; npx vitest run "$@" ;;
  check) npm run --silent check ;;
  lint) npm run --silent lint ;;
  build) npm run --silent build ;;
  fresh) npm run --silent fresh ;;
  e2e) SKALA_ROOT="$(cygpath -m "$root" 2>/dev/null || echo "$root")" node e2e/scenario.mjs ${song:+"$song"} ${3:+"$3"} ;;
  *) echo "Что сделать: test, check, lint, build, fresh или e2e" >&2; exit 2 ;;
esac
