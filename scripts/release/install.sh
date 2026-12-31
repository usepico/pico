#!/bin/sh
version='@version@'
sha256='@sha256@'
repo='@repo@'
asset="pico-$version-darwin-arm64.tar.gz"
tmp=
home=
stopped=
unpacked=
finished=

fail() {
  echo "error: $*" >&2
  exit 1
}

# The version this home runs, or starts next: what pico-launcher runs, else what it staged, else the current one.
target_version() {
  status=$("$home/bin/pico-launcher" status --home "$home" 2>/dev/null)
  for key in '"running":"' '"staged":{"version":"' '"current":"'; do
    found=$(printf '%s' "$status" | sed -n "s/.*$key\([^\"]*\)\".*/\1/p")
    if [ -n "$found" ]; then
      printf '%s' "$found"
      return
    fi
  done
}

# The new app is in place exactly when the directory it was unpacked to is gone, and each move is one rename, so an interruption at any line leaves the home to read this from.
restore_app() {
  moved=
  [ -e "$tmp/app" ] || moved=1
  target=$(target_version)
  if [ -n "$moved" ] && [ "$target" = "$version" ]; then
    rm -rf "$tmp/old/app"
    echo "pico runs $version, or starts it next, so its app stays. Run this command again to finish installing" >&2
    return
  fi
  if [ -n "$moved" ]; then rm -rf "$home/app"; fi
  if [ -d "$tmp/old/app" ]; then
    mv "$tmp/old/app" "$home/app" || echo "error: could not put back the app; the old one is $tmp/old/app" >&2
  fi
}

finish() {
  code=$?
  trap : HUP INT TERM
  if [ -z "$finished" ]; then
    for name in usepico pico-launcher; do
      if [ -f "$tmp/old/$name" ]; then mv -f "$tmp/old/$name" "$home/bin/$name"; fi
    done
    if [ -n "$stopped" ]; then
      echo "starting pico again" >&2
      "$home/bin/usepico" --home "$home" start >&2 || echo "error: could not start it; run: usepico --home $home start" >&2
    fi
    if [ -n "$unpacked" ]; then restore_app; fi
  fi
  if [ -n "$tmp" ] && [ -z "$finished" ] && [ -n "$(ls -A "$tmp/old" 2>/dev/null)" ]; then
    echo "warning: the old binaries are still in $tmp/old; keeping $tmp" >&2
  elif [ -n "$tmp" ]; then
    rm -rf "$tmp"
  fi
  exit "$code"
}

running_version() {
  "$home/bin/pico-launcher" status --home "$home" 2>/dev/null | sed -n 's/.*"running":"\([^"]*\)".*/\1/p'
}

check_window_closed() {
  listing=$(ps -A -o command=) || fail "could not check whether pico's window is open: ps failed"
  for dir in "$home" "$(cd "$home" && pwd -P)"; do
    if printf '%s\n' "$listing" | P="$dir/app/pico.app/Contents/" awk 'index($0, ENVIRON["P"]) == 1 { found = 1 } END { exit !found }'; then
      fail "pico's window is open. Close it, then run this command again"
    fi
  done
}

quote() {
  printf "'%s'" "$(printf '%s' "$1" | sed "s/'/'\\\\''/g")"
}

report() {
  echo
  echo "Open pico's window:"
  echo "  open $(quote "$home/app/pico.app") --args --home $(quote "$home")"
  echo
  echo "Add usepico to your PATH, for example in ~/.zshrc:"
  if [ -n "${PICO_HOME:-}" ]; then
    echo "  export PATH=$(quote "$home/bin"):\"\$PATH\""
    echo "  export PICO_HOME=$(quote "$home")"
  else
    echo "  export PATH=\"\$HOME/.pico-next/bin:\$PATH\""
  fi
}

main() {
  # A command that reads standard input would swallow the rest of a script piped into sh.
  exec </dev/null
  if [ "$(uname -s)" != Darwin ] || [ "$(uname -m)" != arm64 ]; then
    fail "pico $version supports macOS on Apple silicon only, not $(uname -s) $(uname -m)"
  fi
  if [ -z "${PICO_HOME:-}" ] && [ -z "${HOME:-}" ]; then
    fail "could not find a home: set PICO_HOME"
  fi
  home=${PICO_HOME:-$HOME/.pico-next}
  case $home in
    /*) ;;
    *) home=$PWD/$home ;;
  esac
  base=${PICO_RELEASE_URL:-https://github.com/$repo/releases/download/$version}

  trap finish EXIT
  trap 'exit 129' HUP
  trap 'exit 130' INT
  trap 'exit 143' TERM
  mkdir -p "$home" || fail "could not create $home"
  tmp=$(mktemp -d "$home/.install-XXXXXX") || fail "could not create a directory in $home"

  echo "downloading pico $version"
  curl -fsSL --retry 3 -o "$tmp/$asset" "$base/$asset" || fail "could not download $base/$asset"
  actual=$(shasum -a 256 "$tmp/$asset" | cut -d ' ' -f 1)
  if [ "$actual" != "$sha256" ]; then
    fail "$asset has sha256 $actual, expected $sha256"
  fi
  tar -xzf "$tmp/$asset" -C "$tmp" || fail "could not unpack $asset"
  unpacked=1

  check_window_closed

  running=$(running_version)
  if [ -n "$running" ] && [ "$running" != "$version" ]; then
    echo "stopping pico"
    stopped=1
    "$home/bin/usepico" --home "$home" stop || fail "could not stop pico"
  fi
  mkdir -p "$home/bin" "$tmp/old" || fail "could not create $home/bin"
  for name in usepico pico-launcher; do
    if [ -f "$home/bin/$name" ]; then
      cp -p "$home/bin/$name" "$tmp/copy-$name" || fail "could not copy $home/bin/$name"
      mv "$tmp/copy-$name" "$tmp/old/$name"
    fi
  done
  for name in usepico pico-launcher; do
    mv -f "$tmp/bin/$name" "$home/bin/$name" || fail "could not install $home/bin/$name"
  done
  if [ -e "$home/app" ]; then
    mv "$home/app" "$tmp/old/app" || fail "could not move $home/app aside"
    # A window opened since the first check keeps its path in ps after the move.
    check_window_closed
  fi
  mv "$tmp/app" "$home/app" || fail "could not install $home/app"
  "$home/bin/pico-launcher" stage --home "$home" "$tmp/release" || fail "could not stage $version"
  "$home/bin/usepico" --home "$home" start || fail "pico did not start"
  running=$(running_version)
  if [ "$running" != "$version" ]; then
    fail "pico runs ${running:-no version}, not $version"
  fi

  finished=1
  echo "pico $version is running in $home"
  report
}

main
