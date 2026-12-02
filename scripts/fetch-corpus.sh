#!/usr/bin/env sh
# Downloads the 30 widgets of Telegram's widget corpus that the published widgetbench results used, from their public
# source (TelegramMessenger/widget-sandbox, pinned below), into ./corpus. The build bundles them when they are there.
#
# They are not part of this repository: widget-sandbox carries no licence, so we do not redistribute its files. Without
# them the app still runs, on its own built-in sample widgets only; its numbers are then not comparable with the
# published table.
set -eu
REV=1cde0068daba8437f53eac0b61c395d29b8f89e3   # widget-sandbox v0.6.5
BASE="https://raw.githubusercontent.com/TelegramMessenger/widget-sandbox/$REV/corpus"
cd "$(dirname "$0")/.."
n=0
while IFS= read -r f; do
  [ -z "$f" ] && continue
  mkdir -p "corpus/$(dirname "$f")"
  curl -fsSL --retry 3 -o "corpus/$f" "$BASE/$f"
  n=$((n + 1))
done < scripts/corpus-files.txt
echo "fetched $n widgets into corpus/ (widget-sandbox $REV)"
