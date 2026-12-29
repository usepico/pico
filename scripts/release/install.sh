#!/bin/sh
version='@version@'
sha256='@sha256@'
repo='@repo@'
asset="pico-$version-darwin-arm64.tar.gz"
tmp=
home=
stopped=
saved=
finished=

fail() {
  echo "error: $*" >&2
  exit 1
}

finish() {
  code=$?
  trap : HUP INT TERM
  if [ -z "$finished" ]; then
    if [ -n "$saved" ]; then
      for name in pico pico-launcher; do
        if [ -f "$tmp/old/$name" ]; then mv -f "$tmp/old/$name" "$home/bin/$name"; fi
      done
    fi
    if [ -n "$stopped" ]; then
      echo "starting pico again" >&2
      "$home/bin/pico" --home "$home" start >&2 || echo "error: could not start it; run: pico --home $home start" >&2
    fi
  fi
  if [ -n "$tmp" ]; then rm -rf "$tmp"; fi
  exit "$code"
}

running_version() {
  "$home/bin/pico-launcher" status --home "$home" 2>/dev/null | sed -n 's/.*"running":"\([^"]*\)".*/\1/p'
}

quote() {
  printf "'%s'" "$(printf '%s' "$1" | sed "s/'/'\\\\''/g")"
}

report() {
  echo
  echo "Add pico to your PATH, for example in ~/.zshrc:"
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

  if [ "$(running_version)" = "$version" ]; then
    echo "pico $version is already running in $home"
    report
    return
  fi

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

  if [ -n "$(running_version)" ]; then
    echo "stopping pico"
    stopped=1
    "$home/bin/pico" --home "$home" stop || fail "could not stop pico"
  fi
  mkdir -p "$home/bin" "$tmp/old" || fail "could not create $home/bin"
  saved=1
  for name in pico pico-launcher; do
    if [ -f "$home/bin/$name" ]; then mv -f "$home/bin/$name" "$tmp/old/$name" || fail "could not move $home/bin/$name aside"; fi
  done
  for name in pico pico-launcher; do
    mv -f "$tmp/bin/$name" "$home/bin/$name" || fail "could not install $home/bin/$name"
  done
  "$home/bin/pico-launcher" stage --home "$home" "$tmp/release" || fail "could not stage $version"
  "$home/bin/pico" --home "$home" start || fail "pico did not start"
  running=$(running_version)
  if [ "$running" != "$version" ]; then
    fail "pico runs ${running:-no version}, not $version"
  fi

  finished=1
  echo "pico $version is running in $home"
  report
}

main
