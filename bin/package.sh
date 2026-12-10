#!/usr/bin/env sh
# Build dist/bg-cadastre.zip with the skill folder at its root, the layout
# claude.ai expects under Settings > Capabilities > Skills > Upload skill.
set -eu
cd "$(dirname "$0")/.."
mkdir -p dist
rm -f dist/bg-cadastre.zip
cd skills
if command -v zip >/dev/null; then
  zip -qr ../dist/bg-cadastre.zip bg-cadastre -x '*.DS_Store'
else
  python3 -m zipfile -c ../dist/bg-cadastre.zip bg-cadastre
fi
cd ..
echo dist/bg-cadastre.zip
