import { expect, it } from "vitest";

const standIn = `process.on("SIGTERM", () => console.log("term"));
console.log("pid " + process.pid);
setInterval(() => {}, 1000);`;

const ownerScript = `import { ownedBy } from "${import.meta.dirname}/../test/owner.ts";
Bun.spawn(
  [process.execPath, ...(process.env.OWNED ? ["--preload", "${import.meta.dirname}/../test/daemon-owner.ts"] : []), "-e", process.env.STAND_IN],
  { stdout: "inherit", env: { ...process.env, ...(process.env.OWNED ? ownedBy(process.pid) : {}) } },
);
setInterval(() => {}, 1000);`;

const running = (pid: number) => {
  const stat = Bun.spawnSync(["ps", "-p", String(pid), "-o", "stat="])
    .stdout.toString()
    .trim();
  return stat !== "" && !stat.startsWith("Z");
};

const until = async (done: () => boolean, ms: number) => {
  for (let waited = 0; waited < ms && !done(); waited += 50) await Bun.sleep(50);
  return done();
};

const withStandIn = async (
  owned: boolean,
  body: (out: () => string, pid: number) => Promise<void>,
) => {
  const owner = Bun.spawn([process.execPath, "-e", ownerScript], {
    stdout: "pipe",
    stderr: "inherit",
    env: { ...process.env, STAND_IN: standIn, ...(owned ? { OWNED: "1" } : {}) },
  });
  let out = "";
  void (async () => {
    for await (const chunk of owner.stdout) out += new TextDecoder().decode(chunk);
  })();
  let pid = 0;
  try {
    expect(await until(() => /pid \d+/u.test(out), 10_000)).toBe(true);
    pid = Number(/pid (\d+)/u.exec(out)?.[1]);
    owner.kill("SIGKILL");
    await owner.exited;
    await body(() => out, pid);
  } finally {
    owner.kill("SIGKILL");
    if (pid > 0 && running(pid)) process.kill(pid, "SIGKILL");
  }
};

it.concurrent(
  "a process whose owner is gone gets SIGTERM, then SIGKILL when it stays",
  () =>
    withStandIn(true, async (out, pid) => {
      expect(await until(() => out().includes("term"), 3000)).toBe(true);
      expect(await until(() => !running(pid), 8000)).toBe(true);
    }),
  20_000,
);

it.concurrent(
  "a process started without an owner stays when its parent is gone",
  () =>
    withStandIn(false, async (out, pid) => {
      await Bun.sleep(1500);
      expect(running(pid)).toBe(true);
      expect(out()).not.toContain("term");
    }),
  20_000,
);
