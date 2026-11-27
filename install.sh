#!/bin/sh
# AppleMusicDRP installer (Linux, macOS).
#
#   curl -fsSL https://raw.githubusercontent.com/zyoNoob/AppleMusicDRP/main/install.sh | sh
#   curl -fsSL https://raw.githubusercontent.com/zyoNoob/AppleMusicDRP/main/install.sh | sh -s -- --target vesktop
#   ./install.sh --help
#
# Gets a private Node.js (checksum-verified) into the installer's data folder,
# checks for git, then runs the installer core with every argument passed on.
# Env: AMDRP_SOURCE=<dir> uses a local checkout; AMDRP_REF=<branch> picks the
# branch to download when run from the web (default: main).

set -eu

say() { printf '%s\n' "$*" >&2; }
die() { say "error: $*"; exit 1; }

case "$(uname -s)" in
    Linux)  platform=linux;  data="${XDG_DATA_HOME:-$HOME/.local/share}/AppleMusicDRP" ;;
    Darwin) platform=darwin; data="$HOME/Library/Application Support/AppleMusicDRP" ;;
    *) die "unsupported OS $(uname -s); on Windows use install.ps1" ;;
esac
case "$(uname -m)" in
    x86_64|amd64)  arch=x64 ;;
    aarch64|arm64) arch=arm64 ;;
    *) die "unsupported CPU $(uname -m)" ;;
esac

fetch() {
    if command -v curl >/dev/null 2>&1; then curl -fsSL "$1" -o "$2"
    elif command -v wget >/dev/null 2>&1; then wget -qO "$2" "$1"
    else die "need curl or wget"; fi
}

sha256() {
    if command -v sha256sum >/dev/null 2>&1; then sha256sum "$1" | cut -d' ' -f1
    else shasum -a 256 "$1" | cut -d' ' -f1; fi
}

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT INT TERM
mkdir -p "$data"

# --- Node.js ------------------------------------------------------------------
# Newest LTS from nodejs.org's index (one release object per line, newest first).
fetch https://nodejs.org/dist/index.json "$tmp/index.json"
version=$(grep '"lts":"' "$tmp/index.json" | head -n 1 | sed 's/.*"version":"v\([0-9.]*\)".*/\1/')
case "$version" in
    [0-9]*.*) ;;
    *) die "could not read the latest Node.js LTS version" ;;
esac
[ "${version%%.*}" -ge 22 ] || die "latest Node.js LTS ($version) is older than 22"

node="$data/node/bin/node"
if [ -x "$node" ] && [ "$("$node" --version 2>/dev/null)" = "v$version" ]; then
    say "Node.js v$version already set up"
else
    say "Downloading Node.js v$version..."
    file="node-v$version-$platform-$arch.tar.gz"
    fetch "https://nodejs.org/dist/v$version/$file" "$tmp/$file"
    fetch "https://nodejs.org/dist/v$version/SHASUMS256.txt" "$tmp/SHASUMS256.txt"
    want=$(grep "  $file\$" "$tmp/SHASUMS256.txt" | cut -d' ' -f1)
    [ -n "$want" ] || die "no checksum published for $file"
    [ "$(sha256 "$tmp/$file")" = "$want" ] || die "checksum mismatch for $file; not using it"
    tar -xzf "$tmp/$file" -C "$tmp"
    rm -rf "$data/node"
    mv "$tmp/node-v$version-$platform-$arch" "$data/node"
fi

# --- git (Vencord's own updater needs it) ------------------------------------
if [ "$platform" = darwin ]; then
    if [ "$(command -v git || true)" = /usr/bin/git ] && ! xcode-select -p >/dev/null 2>&1; then
        die "git is missing. Run xcode-select --install, then rerun."
    fi
    git --version >/dev/null 2>&1 || die "git is missing. Run xcode-select --install, then rerun."
else
    command -v git >/dev/null 2>&1 || die "Install git first (e.g. sudo apt install git) and rerun."
fi

# --- AppleMusicDRP source -----------------------------------------------------
src="${AMDRP_SOURCE:-}"
if [ -z "$src" ]; then
    case "$0" in
        *install.sh)
            here=$(cd "$(dirname "$0")" && pwd)
            [ -f "$here/installer/cli.mjs" ] && src="$here" ;;
    esac
fi
if [ -z "$src" ]; then
    ref="${AMDRP_REF:-main}"
    say "Downloading AppleMusicDRP ($ref)..."
    fetch "https://github.com/zyoNoob/AppleMusicDRP/archive/refs/heads/$ref.tar.gz" "$tmp/src.tar.gz"
    mkdir "$tmp/src"
    tar -xzf "$tmp/src.tar.gz" -C "$tmp/src" --strip-components=1
    src="$tmp/src"
fi
[ -f "$src/installer/cli.mjs" ] || die "$src is not an AppleMusicDRP checkout"

# --- run the core -------------------------------------------------------------
PATH="$data/node/bin:$PATH"
export PATH
set +e
"$node" "$src/installer/cli.mjs" "$@"
code=$?
set -e
exit "$code"
