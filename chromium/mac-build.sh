#!/bin/sh
# Builds Aer's Chromium on a Mac, from nothing: fetches Chromium at the commit
# in BASE, lays Aer's changes over it, and compiles. Needs Xcode, about 100 GB
# of disk and several hours the first time; later runs only rebuild what changed.
#
#   sh chromium/mac-build.sh
#
# Then, from the repository: npm ci && npm run package:fork
# which leaves release/fork/Aer.app.
#
# The Chromium tree under ~/aer-chromium is this script's own: each run puts
# its files back to BASE before laying Aer's changes over them again.
set -e
ROOT="${AER_CHROMIUM_ROOT:-$HOME/aer-chromium}"
HERE="$(cd "$(dirname "$0")" && pwd)"
BASE="$(tr -d '[:space:]' < "$HERE/BASE")"
case "$(uname -m)" in arm64) CPU=arm64 ;; *) CPU=x64 ;; esac

mkdir -p "$ROOT"
cd "$ROOT"
[ -d depot_tools ] || git clone https://chromium.googlesource.com/chromium/tools/depot_tools.git
export PATH="$ROOT/depot_tools:$PATH"

if [ ! -d chromium/src/.git ]; then
  mkdir -p chromium
  cd chromium
  fetch --nohooks --no-history chromium
  cd src
else
  cd chromium/src
fi

if [ "$(git rev-parse HEAD)" != "$BASE" ]; then
  git fetch --depth 1 origin "$BASE"
  git reset --hard -q
  git checkout -q FETCH_HEAD
  gclient sync -D --no-history
else
  git reset --hard -q
fi

# Aer's changes: the files it adds, then its edits to Chromium's own.
cp -R "$HERE/src/." .
git apply "$HERE/aer.patch"

mkdir -p out/Aer
sed "s/^target_cpu = .*/target_cpu = \"$CPU\"/" "$HERE/args.gn" > out/Aer/args.gn
gn gen out/Aer
autoninja -C out/Aer chrome
echo "Built: $ROOT/chromium/src/out/Aer/Chromium.app"
