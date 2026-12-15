#!/usr/bin/env bash
# Rebuild the Market Mechanics site.
#
#   ./setup.sh          prepare data + screenshots, then build the site into public/
#   ./setup.sh serve    same, then start a live-reloading preview at http://127.0.0.1:1111
#
# Edit or add notes in content/episodes/epNN.md. To add a screenshot from the
# video, write {{ frame(t="12:34", cap="What it shows") }} in the notes; this
# script cuts that exact frame from the video automatically.
set -euo pipefail
cd "$(dirname "$0")"

# Use the system zola if installed, otherwise the bundled one in tools/bin.
ZOLA="$(command -v zola || echo "$PWD/tools/bin/zola")"
for cmd in python3 ffmpeg "$ZOLA"; do
  command -v "$cmd" >/dev/null || { echo "Missing '$cmd'. Install it first (e.g. sudo pacman -S $cmd)."; exit 1; }
done

echo "==> Preparing transcripts, metadata and screenshots"
python3 tools/update.py

if [[ "${1:-}" == "serve" ]]; then
  echo "==> Starting preview (Ctrl+C to stop)"
  exec "$ZOLA" serve
else
  echo "==> Building site"
  "$ZOLA" build
  echo "Done. The site is in $(pwd)/public  (open it with: ./setup.sh serve)"
fi
