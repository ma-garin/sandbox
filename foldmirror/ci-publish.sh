#!/usr/bin/env bash
# APK とテスト結果を配布用ブランチ claude/foldmirror-dist に置く（中身は毎回作り直す）。
set -euo pipefail
cd "$(dirname "$0")"
dist=$(mktemp -d)
cp app/build/outputs/apk/debug/app-debug.apk "$dist/FoldMirror.apk" 2>/dev/null || true
cp helper/build/outputs/apk/debug/helper-debug.apk "$dist/FoldMirrorSettings.apk" 2>/dev/null || true
cp -r out/. "$dist/" 2>/dev/null || true
echo "commit=${GITHUB_SHA} run=${GITHUB_RUN_ID}" > "$dist/BUILD.txt"
cd "$dist"
git init -q -b dist
git add -A
git -c user.name="github-actions[bot]" -c user.email="41898282+github-actions[bot]@users.noreply.github.com" \
  commit -qm "chore: foldmirror build ${GITHUB_SHA}"
git push -qf "https://x-access-token:${GITHUB_TOKEN}@github.com/${GITHUB_REPOSITORY}.git" dist:claude/foldmirror-dist
