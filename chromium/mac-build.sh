#!/bin/sh
# Builds Aer's Chromium on a Mac, from nothing: fetches Chromium at the commit
# in BASE, lays Aer's changes over it, and compiles. Needs Xcode, about 50 GB of
# disk and, the first time, some three hours on an M3 Pro with 18 GB of memory;
# later runs only rebuild what changed.
# It can be stopped, and goes on from there the next time.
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

# Since version 26, Xcode comes without its compiler for graphics code.
xcrun metal --version > /dev/null 2>&1 || xcodebuild -downloadComponent MetalToolchain

mkdir -p "$ROOT/chromium/src"
cd "$ROOT"

# Chromium is fetched without the person's own git settings, which can stop it:
# Git LFS set up but not installed is enough.
export GIT_CONFIG_GLOBAL="$ROOT/gitconfig"
touch "$GIT_CONFIG_GLOBAL"

[ -d depot_tools ] || git clone https://chromium.googlesource.com/chromium/tools/depot_tools.git
export PATH="$ROOT/depot_tools:$PATH"

# What "fetch chromium" would set up, but that also downloads today's Chromium
# before the one in BASE.
cat > chromium/.gclient << 'END'
solutions = [{
  "name": "src",
  "url": "https://chromium.googlesource.com/chromium/src.git",
  "managed": False,
}]
END
cd chromium/src
[ -d .git ] || git init -q
git remote get-url origin > /dev/null 2>&1 || git remote add origin https://chromium.googlesource.com/chromium/src.git

# The file "fetched" names the commit that everything is here for. Until then
# --reset looks into each part again, as one may have been left half unpacked.
if [ "$(cat ../fetched 2> /dev/null)" != "$BASE" ]; then
  git cat-file -e "$BASE^{commit}" 2> /dev/null || git fetch --depth 1 origin "$BASE"
  git checkout -q -f "$BASE"
  (cd .. && gclient sync -D --reset --no-history)
  echo "$BASE" > ../fetched
fi
git reset --hard -q

# Aer's changes: the files it adds, then its edits to Chromium's own.
cp -R "$HERE/src/." .
git apply "$HERE/aer.patch"

# In one piece, unlike on Windows: many small libraries would lie beside
# Chromium.app, and an Aer.app made from it could not start. And without the
# checks Chromium has for its own developers: they slow it down, and any one of
# them that fails closes the whole browser. To look for a mistake in Aer's C++
# make it true below; all of it is compiled again.
mkdir -p out/Aer
{
  sed -e "s/^target_cpu = .*/target_cpu = \"$CPU\"/" -e "s/^is_component_build = .*/is_component_build = false/" -e "/^dcheck_always_on = /d" "$HERE/args.gn"
  echo "dcheck_always_on = false"
} > out/Aer/args.gn
gn gen out/Aer

# How much is compiled at once goes by the memory as well as by the cores.
JOBS=$(($(sysctl -n hw.memsize) / 3221225472))
[ "$JOBS" -lt "$(sysctl -n hw.ncpu)" ] || JOBS="$(sysctl -n hw.ncpu)"
autoninja -C out/Aer -j "$JOBS" chrome
echo "Built: $ROOT/chromium/src/out/Aer/Chromium.app"
