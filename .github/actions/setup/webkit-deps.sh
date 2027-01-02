#!/usr/bin/env bash
# Usage: webkit-deps.sh <seconds for the first source> <seconds for the second source>
#
# Installs Playwright's WebKit and its Ubuntu packages. The runner image's apt mirror sometimes serves
# 100 kB/s, so the download of the packages has a time limit, and what is missing after it comes from
# the next mirror in /etc/apt/apt-mirrors.txt. The limit is on the download only, never on dpkg.
set -euo pipefail

first=$1
second=$2
start=$SECONDS
log() { echo "webkit-deps: $* (after $((SECONDS - start)) s)"; }
playwright() { bun run --cwd packages/relay-service playwright "$@"; }

sudo timeout --kill-after=5 60 apt-get update -qq || log "apt-get update did not finish, using the package lists of the image"

dry_run=$(playwright install-deps --dry-run webkit || true)
if grep -q "All system dependencies are installed" <<<"$dry_run"; then
  packages=""
else
  packages=$(sed -n 's/^  \([^ ]*\)$/\1/p' <<<"$dry_run" | tr '\n' ' ')
  test -n "$packages" || { echo "$dry_run"; echo "webkit-deps: no package list from playwright install-deps --dry-run"; exit 1; }
fi

if [ -n "$packages" ]; then
  apt_install=(apt-get install -y --no-install-recommends)
  if ! sudo timeout --kill-after=5 "$first" "${apt_install[@]}" --download-only $packages; then
    log "the first source did not finish in $first s, fetching the rest from the second"
    mirrors=/etc/apt/apt-mirrors.txt
    to=$(awk 'NR==2 {print $1}' $mirrors)
    test -n "$to" || { echo "webkit-deps: $mirrors has no second mirror"; exit 1; }
    archives=/var/cache/apt/archives
    todo=$(sudo apt-get install --print-uris -qq -y --no-install-recommends $packages | awk -F"'" '{print $2 " " $3}')
    config=$(mktemp)
    errors=$(mktemp)
    while read -r uri name _size _sum; do
      case $uri in "mirror+file:$mirrors"/*) uri="${to%/}/${uri#"mirror+file:$mirrors"/}" ;; esac
      printf 'url = "%s"\noutput = "%s/%s"\n' "$uri" "$archives" "$name" >>"$config"
    done <<<"$todo"
    sudo timeout --kill-after=5 "$second" curl --silent --show-error --fail --location --parallel --parallel-max 8 --config "$config" 2>"$errors" ||
      { head -3 "$errors"; log "the second source did not finish in $second s"; }
    while read -r _uri name _size sum; do
      case $sum in
        SHA256:*) echo "${sum#SHA256:}  $archives/$name" | sudo sha256sum --check --quiet - || sudo rm -f "$archives/$name" ;;
        MD5Sum:*) echo "${sum#MD5Sum:}  $archives/$name" | sudo md5sum --check --quiet - || sudo rm -f "$archives/$name" ;;
        *) echo "webkit-deps: unexpected checksum $sum for $name"; exit 1 ;;
      esac
    done <<<"$todo"
  fi
  log "packages downloaded"
  # --no-download fails when a package is not in the cache, so the unpacking never waits on a mirror.
  sudo "${apt_install[@]}" --no-download $packages
  log "packages installed"
fi

playwright install webkit
log "webkit installed"
