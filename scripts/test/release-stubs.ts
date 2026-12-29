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

export const launcherStub = `#!/bin/sh
[ -c /dev/stdin ] || echo launcher >> "$HOME/stdin-was-the-script"
cmd=$1
home=$3
state="$home/state"
case $cmd in
  status)
    current=$(cat "$state/current" 2>/dev/null)
    running=$(cat "$state/running" 2>/dev/null)
    staged=null
    [ -s "$state/staged" ] && staged="{\\"version\\":\\"$(cat "$state/staged")\\",\\"attempts\\":0}"
    if [ -n "$running" ]; then
      printf '{"current":"%s","previous":null,"staged":%s,"running":"%s","launcher":{"pid":1},"exited":null}\\n' "$current" "$staged" "$running"
    else
      printf '{"current":"%s","previous":null,"staged":%s,"running":null,"launcher":null,"exited":null}\\n' "$current" "$staged"
    fi
    ;;
  stage)
    release=$4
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
[ -c /dev/stdin ] || echo pico >> "$HOME/stdin-was-the-script"
home=$2
state="$home/state"
case $3 in
  start)
    mkdir -p "$state"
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
      if [ -f "$home/versions/$staged/fail-trial" ]; then
        rm "$state/staged"
        cp "$state/current" "$state/running"
      else
        echo "$staged" > "$state/running"
      fi
    else
      cp "$state/current" "$state/running"
    fi
    echo "pico is running"
    ;;
  stop)
    echo stop >> "$state/stops"
    rm -f "$state/running"
    echo "pico stopped"
    ;;
esac
`;

