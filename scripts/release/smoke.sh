#!/bin/bash
# usage: smoke.sh <stage dir> <binaries dir> <dist dir> <version> <repo>
set -euo pipefail

stage=$(cd "$1" && pwd)
binaries=$(cd "$2" && pwd)
dist=$(cd "$3" && pwd)
version=$4 repo=$5
next="${version%.*}.$((${version##*.} + 1))"
work=$(mktemp -d)
home="$work/home"
mkdir "$work/empty"

# A home with an empty HOME, and a PATH that has none of bun, cargo and node.
run() {
  env -i HOME="$work/empty" PATH=/usr/bin:/bin PICO_HOME="$home" "$@"
}

stop_pico() {
  run "$home/bin/pico" stop >/dev/null 2>&1 || true
  rm -rf "$work"
}
trap stop_pico EXIT

fail() {
  echo "smoke: $*" >&2
  exit 1
}

running() {
  local status
  status=$(run "$home/bin/pico" status) || fail "pico is not running"
  echo "$status"
  echo "$status" | grep -qx "running: $1" || fail "pico does not run $1"
}

for tool in bun cargo node; do
  if run sh -c "command -v $tool" >/dev/null; then fail "$tool is on the smoke test's PATH"; fi
done

echo "== install $version into an empty home"
run PICO_RELEASE_URL="file://$dist" /bin/sh "$dist/install.sh"
running "$version"

echo "== package $next, which is only built here and never published"
cp -R "$stage" "$work/stage"
printf '{"version":"%s"}\n' "$next" >"$work/stage/release/release.json"
bun "$(dirname "$0")/../release-package.ts" --stage "$work/stage" --binaries "$binaries" \
  --version "$next" --repo "$repo" --out "$work/next"

echo "== a package with one changed byte is refused and $version keeps running"
cp -R "$work/next" "$work/changed"
archive="$work/changed/pico-$next-darwin-arm64.tar.gz"
byte=$(dd if="$archive" bs=1 skip=100 count=1 2>/dev/null | od -An -tu1 | tr -d ' ')
printf '%b' "$(printf '\\0%03o' $((byte == 255 ? 254 : byte + 1)))" | dd of="$archive" bs=1 seek=100 conv=notrunc 2>/dev/null
if run PICO_RELEASE_URL="file://$work/changed" /bin/sh "$work/changed/install.sh"; then
  fail "a package with one changed byte was installed"
fi
running "$version"

echo "== upgrade to $next over the running $version"
run PICO_RELEASE_URL="file://$work/next" /bin/sh "$work/next/install.sh"
running "$next"

echo "== stop"
run "$home/bin/pico" stop
if run "$home/bin/pico" status; then fail "pico still runs after stop"; fi
