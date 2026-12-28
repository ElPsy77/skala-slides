#!/usr/bin/env bash
# Пора ли публиковать сайт. Пишет yes=true, а если нет, объясняет, чего ждёт. Ошибкой ожидание не бывает.
set -euo pipefail
cd "$(dirname "$0")/.."

wait_for() {
  echo "::notice title=Сайт проверен, но не опубликован::$1"
  exit 0
}

kind=$(gh api "repos/$GITHUB_REPOSITORY/pages" --jq .build_type 2>/dev/null) || kind=""
[ "$kind" = workflow ] || wait_for "Публикацию включает владелец: Settings → Pages → Source → GitHub Actions. Потом нажмите здесь Run workflow."

ours="v$(sed -n 's/^__version__ = "\(.*\)"/\1/p' server/skala/__init__.py)"
latest=$(gh api "repos/$GITHUB_REPOSITORY/releases/latest" --jq .tag_name 2>/dev/null) || latest="неизвестно какая"
[ "$EVENT" = workflow_dispatch ] || [ "$ours" = "$latest" ] || wait_for "Сайт рассказывает о версии $ours, а для всех выпущена $latest. Он выйдет сам, когда выпустят $ours. Нужен раньше: нажмите здесь Run workflow."

echo "yes=true" >> "$GITHUB_OUTPUT"
