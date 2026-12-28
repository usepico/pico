export const wrapper = `d=$1
printf '%s\\n' "$$" >"$d/pid.tmp" && mv -f "$d/pid.tmp" "$d/pid"
end() {
  printf '%s\\n' "$1" >"$d/exit.$$.tmp" && ln "$d/exit.$$.tmp" "$d/exit" 2>/dev/null
  rm -f "$d/exit.$$.tmp"
  kill -KILL 0
}
stopped() {
  trap '' TERM
  kill -TERM 0 2>/dev/null
  (sleep 0.5; kill -KILL "$cmd" 2>/dev/null) &
  wait "$cmd"
  read -r why <"$d/stop" || why=killed
  end "$why"
}
trap stopped TERM
bash -c "$3" </dev/null >"$d/out" 2>&1 &
cmd=$!
(trap - TERM; sleep "$2" && printf 'timeout %s\\n' "$2" >"$d/stop" && { kill -TERM $$ 2>/dev/null; sleep 5; end "timeout $2"; }) &
wait "$cmd"
end "exited $?"
`;

export const unixLaunch = (dir: string, timeout: number, command: string) => [
  "bash",
  "-c",
  wrapper,
  "pico-shell",
  dir,
  String(timeout),
  command,
];

export const unixWrapperName = (dir: string) => `pico-shell-${dir.split("/").at(-1)}`;
