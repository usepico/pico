#!/bin/bash
# usage: smoke.sh <stage dir with release/ and app/> <binaries dir> <dist dir> <version> <repo>
# With SMOKE_SCREENSHOT set, the packaged app's window is saved there as a PNG.
set -euo pipefail

stage=$(cd "$1" && pwd)
binaries=$(cd "$2" && pwd)
dist=$(cd "$3" && pwd)
version=$4 repo=$5
desktop="$(cd "$(dirname "$0")/../../plugins/ui/desktop/scripts" && pwd)"
bump() { echo "${version%.*}.$((${version##*.} + $1))"; }
next=$(bump 1) last=$(bump 2) after=$(bump 3) refused=$(bump 4)
work=$(mktemp -d)
home="$work/pico home"
app="$home/app/pico.app"
safe_path=/usr/bin:/bin
mkdir "$work/empty"

bun "$desktop/../test/smoke-model.ts" serve "$work/model-url" &
model_pid=$!
for _ in $(seq 100); do
  if [ -s "$work/model-url" ]; then break; fi
  sleep 0.1
done
model_url=$(cat "$work/model-url")
open_pid=

run() {
  env -i HOME="$work/empty" PATH="$safe_path" PICO_HOME="$home" ANTHROPIC_BASE_URL="$model_url" "$@"
}

# The processes that run from the home's app, as pid and command line. LaunchServices starts them by the path with its
# symbolic links resolved.
app_processes() {
  ps -A -o pid=,command= | P="$(cd "$home" && pwd -P)/app/pico.app/Contents/" awk '{ line = $0; sub(/^ *[0-9]+ /, "", line); if (index(line, ENVIRON["P"]) == 1) print $0 }'
}

close_window() {
  if [ -n "$open_pid" ]; then kill "$open_pid" 2>/dev/null || true; fi
  for _ in $(seq 100); do
    if [ -z "$(app_processes)" ]; then break; fi
    sleep 0.1
  done
  open_pid=
}

cleanup() {
  close_window
  run "$home/bin/usepico" stop >/dev/null 2>&1 || true
  kill "$model_pid" 2>/dev/null || true
  kill "${server_pid:-}" 2>/dev/null || true
  rm -rf "$work"
}
trap cleanup EXIT

fail() {
  echo "smoke: $*" >&2
  exit 1
}

running() {
  local status
  status=$(run "$home/bin/usepico" status) || fail "pico is not running"
  echo "$status"
  echo "$status" | grep -qx "running: $1" || fail "pico does not run $1"
}

# The app is read from itself: Electron reports the version of its own package.json.
opens() {
  codesign --verify --deep --strict "$app" || fail "the signature of $app is not valid"
  bun "$desktop/smoke-app.ts" --exe "$app/Contents/MacOS/pico" --home "$home" --version "$1" --path "$safe_path" "${@:2}"
}

installed() {
  run PICO_RELEASE_URL="file://$1" /bin/sh "$1/install.sh" | tee "$work/install.out"
  running "$2"
}

package() {
  echo "== package $1, which is only built here and never published"
  printf '{"version":"%s"}\n' "$1" >"$work/stage/release/release.json"
  bun "$desktop/package-app.ts" --platform darwin --version "$1" --out "$work/stage/app"
  bun "$(dirname "$0")/../release-package.ts" --target darwin-arm64 --stage "$work/stage" --binaries "$binaries" \
    --version "$1" --repo "$repo" --out "$work/$1"
}


# Its own bytes for each program, so that an update really replaces them: a new code signature identifier changes the
# bytes and leaves a program that runs. An update reads the blob and the index, so no archive is packed.
package_with_own_binaries() {
  mkdir "$work/binaries-$1"
  for name in usepico pico-launcher; do
    cp "$binaries/$name" "$work/binaries-$1/$name"
    codesign --force -s - -i "pico.smoke.$1" "$work/binaries-$1/$name"
  done
  printf '{"version":"%s"}\n' "$1" >"$work/stage/release/release.json"
  bun "$desktop/package-app.ts" --platform darwin --version "$1" --out "$work/stage/app"
  mkdir -p "$work/stage/bin" "$work/$1"
  cp "$work/binaries-$1/usepico" "$work/binaries-$1/pico-launcher" "$work/stage/bin/"
  bun "$(dirname "$0")/../release-blob.ts" --target darwin-arm64 --stage "$work/stage" --version "$1" --out "$work/$1"
}

# A web server that answers byte ranges of what `serve_version` publishes, as GitHub does, and logs what it is asked.
cat >"$work/serve.ts" <<'TS'
const [root, portFile, log] = Bun.argv.slice(2);
const { appendFileSync } = await import("node:fs");
const server = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  async fetch(request) {
    const { pathname } = new URL(request.url);
    const wanted = request.headers.get("range");
    appendFileSync(log, `${pathname} ${wanted ?? ""}\n`);
    const file = Bun.file(root + decodeURIComponent(pathname));
    if (!(await file.exists())) return new Response("not found", { status: 404 });
    const range = /^bytes=(\d+)-(\d+)$/u.exec(wanted ?? "");
    if (range === null) return new Response(file);
    const start = Number(range[1]);
    const end = Math.min(Number(range[2]), file.size - 1);
    return new Response(file.slice(start, end + 1), {
      status: 206,
      headers: { "content-range": `bytes ${start}-${end}/${file.size}` },
    });
  },
});
await Bun.write(portFile, String(server.port));
TS
mkdir "$work/served"
: >"$work/requests.log"
bun "$work/serve.ts" "$work/served" "$work/port" "$work/requests.log" &
server_pid=$!
for _ in $(seq 100); do
  if [ -s "$work/port" ]; then break; fi
  sleep 0.1
done
server_url="http://127.0.0.1:$(cat "$work/port")"

# Publishes the blob and the index of a version packaged in $work/<version>, and points the update pointer at it.
serve_version() {
  mkdir -p "$work/served/$1" "$work/served/update"
  cp "$work/$1"/pico-"$1"-darwin-arm64.blob "$work/$1"/pico-"$1"-darwin-arm64.index.json.gz "$work/served/$1/"
  printf '{"version":"%s"}' "$1" >"$work/served/update/version.json"
  : >"$work/requests.log"
}

for tool in bun cargo node; do
  if run sh -c "command -v $tool" >/dev/null; then fail "$tool is on the smoke test's PATH"; fi
done

echo "== the blob and the index rebuild bin, release and app as the archive holds them"
bun "$(dirname "$0")/verify-blob.ts" --dist "$dist" --version "$version" --target darwin-arm64

echo "== install $version into an empty home"
installed "$dist" "$version"
grep -q "^  open '$app' --args --home '$home'$" "$work/install.out" || fail "install.sh did not print the open command"
xattr -l "$app" | grep -q quarantine && fail "the installed app is quarantined"

echo "== pico calls the fake model, and the window shows its reply"
run "$home/bin/usepico" stop
bun "$desktop/../test/smoke-model.ts" seed "$home" "$work/agent.db"
run "$home/bin/usepico" start
running "$version"
opens "$version" --message "hello from $version" ${SMOKE_SCREENSHOT:+--screenshot "$SMOKE_SCREENSHOT"}

cp -R "$stage" "$work/stage"
package "$next" >/dev/null
package "$last" >/dev/null

echo "== an app download with one changed byte is refused, and $version keeps running with its app"
cp -R "$work/$next" "$work/changed"
archive="$work/changed/pico-$next-darwin-arm64.tar.gz"
at=$(($(stat -f %z "$archive") - 100000))
byte=$(dd if="$archive" bs=1 skip=$at count=1 2>/dev/null | od -An -tu1 | tr -d ' ')
printf '%b' "$(printf '\\0%03o' $((byte == 255 ? 254 : byte + 1)))" | dd of="$archive" bs=1 seek=$at conv=notrunc 2>/dev/null
if run PICO_RELEASE_URL="file://$work/changed" /bin/sh "$work/changed/install.sh"; then
  fail "a package with one changed byte was installed"
fi
running "$version"
opens "$version"

echo "== upgrade to $next over a home that has pico but no app, as 2026.1230.0 left it"
rm -rf "$home/app"
installed "$work/$next" "$next"
opens "$next"

echo "== the printed command opens the app for the home, and an upgrade refuses while that window is open"
printed=$(sed -n 's/^  \(open .*\)$/\1/p' "$work/install.out")
userdata="$work/open-data"
(cd "$work/empty" && env -i HOME="$work/empty" PATH="$safe_path" /bin/bash -c "$printed --background --user-data-dir=$userdata")
for _ in $(seq 600); do
  line=$(app_processes | grep -F -e "/app/pico.app/Contents/MacOS/pico " | grep -F -e "--user-data-dir=$userdata" | head -n 1 || true)
  if [ -n "$line" ]; then break; fi
  sleep 0.1
done
[ -n "$line" ] || fail "the printed command did not open the app"
echo "$line" | grep -qF -- "--home $home" || fail "the app was not opened for $home: $line"
open_pid=$(echo "$line" | awk '{ print $1 }')
# The window is connected when a process of the app holds an established connection to the port in the home's server.json.
port=
connected=
for _ in $(seq 300); do
  [ -n "$port" ] || port=$(sed -n 's/.*"port": *\([0-9][0-9]*\).*/\1/p' "$home/data/@usepico/server/server.json" 2>/dev/null)
  pids=$(app_processes | awk '{ print $1 }' | paste -sd, -)
  if [ -n "$port" ] && [ -n "$pids" ] && lsof -nP -a -p "$pids" -iTCP:"$port" -sTCP:ESTABLISHED 2>/dev/null | grep -q ESTABLISHED; then
    connected=1
    break
  fi
  sleep 0.2
done
[ -n "$connected" ] || fail "the window opened by the printed command holds no connection to the daemon of $home on port ${port:-?}"
echo "the window opened by the printed command is connected to the daemon of $home on port $port"
for _ in $(seq 100); do
  if [ -d "$userdata/Local Storage" ] || [ -f "$userdata/Preferences" ]; then break; fi
  sleep 0.2
done
if run PICO_RELEASE_URL="file://$work/$last" /bin/sh "$work/$last/install.sh" 2>"$work/refused.err"; then
  fail "an upgrade went on while the window was open"
fi
cat "$work/refused.err"
grep -q "window is open" "$work/refused.err" || fail "the refusal does not say that the window is open"
running "$next"
[ "$(plutil -extract CFBundleShortVersionString raw "$app/Contents/Info.plist")" = "$next" ] || fail "the app changed while its window was open"
close_window

echo "== upgrade to $last over the installed $next, once the window is closed"
installed "$work/$last" "$last"
opens "$last"

echo "== usepico update reaches $after from a local server, beside the running $last, with both programs changed"
package_with_own_binaries "$after" >/dev/null
serve_version "$after"
launcher_before=$(run "$home/bin/usepico" status | sed -n 's/^launcher: pid *//p')
run PICO_UPDATE_URL="$server_url" "$home/bin/usepico" update | tee "$work/update.out"
grep -qx "pico updated to $after (from $last)" "$work/update.out" || fail "update did not say that pico updated to $after"
running "$after"
for name in usepico pico-launcher; do
  cmp "$home/bin/$name" "$work/binaries-$after/$name" || fail "$name is not the one of $after after the update"
done
[ "$(run "$home/bin/usepico" status | sed -n 's/^launcher: pid *//p')" != "$launcher_before" ] || fail "the launcher that runs is still the one of $last"
opens "$after"
grep -q "blob" "$work/requests.log" || fail "update did not ask the server for the blob"
if grep -q "tar.gz" "$work/requests.log"; then fail "update asked for the whole archive"; fi
cat "$work/requests.log"

echo "== an update to $refused, which pico cannot stage, puts the programs of $after back and leaves pico running"
pid_before=$(run "$home/bin/usepico" status | sed -n 's/^launcher: pid *//p')
rm "$work/stage/release/pico-runtime"
package_with_own_binaries "$refused" >/dev/null
serve_version "$refused"
if run PICO_UPDATE_URL="$server_url" "$home/bin/usepico" update; then fail "an update to a version that cannot be staged succeeded"; fi
running "$after"
for name in usepico pico-launcher; do
  cmp "$home/bin/$name" "$work/binaries-$after/$name" || fail "$name was not put back after the refused update"
done
[ "$(run "$home/bin/usepico" status | sed -n 's/^launcher: pid *//p')" = "$pid_before" ] || fail "the refused update restarted pico"
opens "$after"

echo "== stop"
run "$home/bin/usepico" stop
if run "$home/bin/usepico" status; then fail "pico still runs after stop"; fi
