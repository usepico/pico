import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach } from "vitest";

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

export const tempDir = () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "release-install-")));
  roots.push(root);
  return root;
};

export const written = (path: string, text: string, mode = 0o755) =>
  writeFileSync(path, text, { mode });

// The launcher is a real process, a sleep, so that an installer that kills it by pid is seen doing so.
const aliveFunction = `alive() {
  pid=$(cat "$state/launcher" 2>/dev/null)
  [ -n "$pid" ] && kill -0 "$pid" 2>/dev/null && [ "$(ps -o stat= -p "$pid" | cut -c1)" != Z ]
}
`;

export const launcherStub = `#!/bin/sh
[ -c /dev/stdin ] || echo launcher >> "$HOME/stdin-was-the-script"
cmd=$1
home=$3
state="$home/state"
${aliveFunction}case $cmd in
  status)
    tail -n 1 "$0" >> "$state/status-by" 2>/dev/null
    current=$(cat "$state/current" 2>/dev/null)
    running=
    alive && running=$(cat "$state/running" 2>/dev/null)
    staged=null
    [ -s "$state/staged" ] && staged="{\\"version\\":\\"$(cat "$state/staged")\\",\\"failures\\":[]}"
    runningjson=null
    launcher=null
    [ -n "$running" ] && runningjson="\\"$running\\""
    alive && launcher="{\\"pid\\":$(cat "$state/launcher"),\\"daemon\\":null,\\"failures\\":[],\\"stopping\\":false}"
    printf '{"current":"%s","previous":null,"staged":%s,"running":%s,"launcher":%s,"exited":null}\\n' "$current" "$staged" "$runningjson" "$launcher"
    ;;
  stage)
    release=$4
    if [ -f "$release/lock-tmp" ]; then
      locked=$(cd "$release/.." && pwd)/locked
      mkdir "$locked"
      touch "$locked/file"
      chmod 555 "$locked"
      if [ -f "$release/unlock-soon" ]; then (sleep 2; chmod 755 "$locked") </dev/null >/dev/null 2>&1 & fi
    fi
    [ -f "$release/lock-bin" ] && chmod 555 "$home/bin"
    if [ -f "$release/refuse-stage" ]; then
      echo "pico-launcher: refused to stage" >&2
      exit 1
    fi
    if [ -f "$release/hang-stage" ]; then
      touch "$home/hung"
      sleep 2
      exit 1
    fi
    version=$(sed -n 's/.*"version":"\\([^"]*\\)".*/\\1/p' "$release/release.json")
    mkdir -p "$home/versions" "$state"
    if [ "$version" = "$(cat "$state/current" 2>/dev/null)" ] || [ "$version" = "$(cat "$state/staged" 2>/dev/null)" ]; then
      echo "already current or staged"
      exit 0
    fi
    mv "$release" "$home/versions/$version"
    if [ -s "$state/current" ]; then echo "$version" > "$state/staged"; else echo "$version" > "$state/current"; fi
    ;;
esac
`;

export const picoStub = `#!/bin/sh
[ -c /dev/stdin ] || echo usepico >> "$HOME/stdin-was-the-script"
home=$2
state="$home/state"
${aliveFunction}launch() { alive || { sleep 100 </dev/null >/dev/null 2>&1 & echo $! > "$state/launcher"; }; }
case $3 in
  start)
    mkdir -p "$state"
    alive && echo start >> "$state/start-while-launcher-alive"
    alive || rm -f "$state/running"
    if [ -s "$state/running" ]; then
      if [ -f "$state/starting" ]; then sleep 1; rm "$state/starting"; fi
      echo "pico is already running"
    elif [ -s "$state/staged" ]; then
      staged=$(cat "$state/staged")
      if [ -f "$home/versions/$staged/hang-start" ]; then
        rm "$home/versions/$staged/hang-start"
        touch "$home/hung-start"
        sleep 2
        exit 1
      fi
      if [ -f "$home/versions/$staged/fail-start" ]; then
        rm "$home/versions/$staged/fail-start"
        echo "$staged" > "$state/running"
        launch
        exit 1
      fi
      if [ -f "$home/versions/$staged/fail-trial" ]; then
        rm "$state/staged"
        cp "$state/current" "$state/running"
      else
        echo "$staged" > "$state/running"
      fi
    else
      cp "$state/current" "$state/running"
    fi
    launch
    echo "pico is running"
    ;;
  stop)
    echo stop >> "$state/stops"
    if grep -q "hang""-stop" "$0"; then sleep 20; exit 1; fi
    rm -f "$state/running"
    if alive; then
      if [ -f "$state/linger" ]; then (sleep 2; kill "$(cat "$state/launcher")") </dev/null >/dev/null 2>&1 &
      else kill "$(cat "$state/launcher")"; fi
    fi
    echo "pico stopped"
    ;;
esac
`;
