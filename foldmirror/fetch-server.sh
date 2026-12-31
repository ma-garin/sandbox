#!/usr/bin/env bash
# scrcpy 公式サーバー（Apache-2.0）を取得し、SHA-256 を固定値で照合する。
set -euo pipefail
cd "$(dirname "$0")"
VERSION=5.2
SHA256=24c077cb675b72adfa759e9d46a561585201a999fba172e196de85c71aae7e56
mkdir -p app/src/main/assets
curl -fsSL -o app/src/main/assets/scrcpy-server \
  "https://github.com/Genymobile/scrcpy/releases/download/v${VERSION}/scrcpy-server-v${VERSION}"
echo "${SHA256}  app/src/main/assets/scrcpy-server" | sha256sum -c -
