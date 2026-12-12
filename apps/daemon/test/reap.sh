#!/bin/sh
# Kills the processes a test started: every member of the given process groups and every process
# descended from one, so a child that left its group, as a launchctl the CLI runs does, goes too.
#   reap.sh kill <pgid>...  kills them now.
#   reap.sh watch           reads lines until its stdin closes, then kills what they left owned:
#                           "+<pgid>" and "-<pgid>" add and drop a group, "+@<dir>" and "-@<dir>" a
#                           directory whose file names are group ids. Its stdin closes when the
#                           test process that holds the other end exits, however it exits.
set -u

tree() {
  ps -A -o pid=,ppid=,pgid= | awk -v groups=" $* " '
    { pid[NR] = $1; parent[$1] = $2; if (index(groups, " " $3 " ")) hit[$1] = 1 }
    END {
      do {
        grew = 0
        for (i = 1; i <= NR; i++)
          if (!(pid[i] in hit) && (parent[pid[i]] in hit)) { hit[pid[i]] = 1; grew = 1 }
      } while (grew)
      for (p in hit) print p
    }' | sort -n | tr '\n' ' '
}

# Stopped processes cannot fork, so the tree stops growing before the kill.
kill_trees() {
  [ $# -gt 0 ] || return 0
  for group; do kill -s STOP -- "-$group" 2>/dev/null; done
  seen=
  while found=$(tree "$@") && [ "$found" != "$seen" ]; do
    seen=$found
    kill -s STOP $found 2>/dev/null
  done
  [ -z "$seen" ] || kill -s KILL $seen 2>/dev/null
  for group; do kill -s KILL -- "-$group" 2>/dev/null; done
  return 0
}

# Drops one word from a list kept as " a b c ".
dropped() {
  case $1 in
    *" $2 "*) printf '%s' "${1%% "$2" *} ${1#* "$2" }" ;;
    *) printf '%s' "$1" ;;
  esac
}

watch() {
  groups=' '
  dirs=' '
  while IFS= read -r line; do
    case $line in
      +@*) dirs="$dirs${line#+@} " ;;
      -@*) dirs=$(dropped "$dirs" "${line#-@}") ;;
      +*) groups="$groups${line#+} " ;;
      -*) groups=$(dropped "$groups" "${line#-}") ;;
    esac
  done
  for dir in $dirs; do
    for file in "$dir"/*; do
      [ -e "$file" ] && groups="$groups${file##*/} "
    done
  done
  kill_trees $groups
}

case ${1-} in
  kill) shift && kill_trees "$@" ;;
  watch) watch ;;
  *) echo "usage: reap.sh kill <pgid>... | reap.sh watch" >&2 && exit 64 ;;
esac
