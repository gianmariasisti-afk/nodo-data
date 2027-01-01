#!/usr/bin/env bash
# Commit one file to main when it changed, retrying when another job pushed first. Usage: push-file.sh <path> <message>
set -euo pipefail
git config user.name "nodo-data bot"; git config user.email "actions@users.noreply.github.com"
[ -n "$(git status --porcelain -- "$1")" ] || { echo "$1: no change"; exit 0; }
cp "$1" "$RUNNER_TEMP/push-file"
for i in 1 2 3 4; do
  git fetch -q origin main && git reset -q --hard origin/main
  cp "$RUNNER_TEMP/push-file" "$1"; git add "$1"
  git diff --cached --quiet && exit 0
  git commit -q -m "$2"
  git push -q origin HEAD:main && { echo "Pushed $1"; exit 0; }
  sleep 5
done
echo "Could not push $1"; exit 1
