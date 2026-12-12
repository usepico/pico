// A stand-in for launchctl that runs the jobs it bootstraps as launchd would: in a process group of
// their own, with the plist's environment, directory and log. It never touches the real launchd.
// It keeps its jobs under $FAKE_LAUNCHD and appends each call's arguments to $FAKE_LAUNCHD/calls,
// one line per call. While $FAKE_LAUNCHD/refuse exists, bootstrap fails as launchd's does; while
// $FAKE_LAUNCHD/hang exists, every call hangs. When $FAKE_LAUNCHD/hide-once exists, the next print
// removes it and finds no job, as a print does just before another start loads the job.
const state = Bun.env["FAKE_LAUNCHD"] ?? "";
const [verb = "", target = "", file = ""] = Bun.argv.slice(2);

// The CLI runs launchctl in a process group of its own, out of reach of a kill of the CLI's group,
// so each call registers its group with the test's reaper until it exits.
const registered = `${state}/pids/${process.pid}`;
await Bun.write(registered, "");
process.on("exit", () => Bun.spawnSync(["rm", "-f", registered]));

interface Plist {
  readonly Label: string;
  readonly ProgramArguments: ReadonlyArray<string>;
  readonly WorkingDirectory: string;
  readonly EnvironmentVariables: Readonly<Record<string, string>>;
  readonly StandardErrorPath: string;
}

interface Job {
  readonly plist: string;
  readonly pid: number | undefined;
  readonly runs: number | undefined;
}

const say = (text: string) => Bun.write(Bun.stdout, `${text}\n`);
const complain = (text: string) => Bun.write(Bun.stderr, `${text}\n`);

const labelOf = (service: string) => service.split("/").at(-1) ?? "";
const jobFile = (label: string) => `${state}/jobs/${label}.json`;

const jobOf = async (label: string): Promise<Job | undefined> => {
  const stored = Bun.file(jobFile(label));
  return (await stored.exists()) ? ((await stored.json()) as Job) : undefined;
};

const alive = (pid: number | undefined) => {
  if (pid === undefined) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

const launched = async (path: string, runs: number): Promise<Job> => {
  const converted = Bun.spawnSync(["plutil", "-convert", "json", "-o", "-", path]);
  const plist = JSON.parse(converted.stdout.toString()) as Plist;
  const appended = ': >"$1/$$" && shift && exec "$@" >>"$0" 2>&1';
  const child = Bun.spawn(
    [
      "/bin/sh",
      "-c",
      appended,
      plist.StandardErrorPath,
      `${state}/pids`,
      ...plist.ProgramArguments,
    ],
    {
      cwd: plist.WorkingDirectory,
      env: { ...plist.EnvironmentVariables },
      stdin: "ignore",
      detached: true,
    },
  );
  child.unref();
  const job = { plist: path, pid: child.pid, runs: runs + 1 };
  await Bun.write(jobFile(plist.Label), JSON.stringify(job));
  return job;
};

const label = labelOf(verb === "bootstrap" ? "" : target);
const calls = Bun.file(`${state}/calls`);
const earlier = (await calls.exists()) ? await calls.text() : "";
await Bun.write(calls, `${earlier}${Bun.argv.slice(2).join(" ")}\n`);
if (await Bun.file(`${state}/hang`).exists()) await Bun.sleep(3_600_000);
switch (verb) {
  case "print": {
    const hidden = Bun.file(`${state}/hide-once`);
    const hides = await hidden.exists();
    if (hides) await hidden.delete();
    const job = hides ? undefined : await jobOf(label);
    if (job === undefined) {
      await complain(`Could not find service "${label}" in domain for user gui`);
      process.exit(113);
    }
    const runs = `\truns = ${job.runs ?? 0}`;
    await say(
      alive(job.pid)
        ? `\tstate = running\n${runs}\n\tpid = ${job.pid}`
        : `\tstate = not running\n${runs}`,
    );
    break;
  }
  case "bootstrap": {
    if (await Bun.file(`${state}/refuse`).exists()) {
      await complain("Bootstrap failed: 5: Input/output error");
      process.exit(5);
    }
    const converted = Bun.spawnSync(["plutil", "-extract", "Label", "raw", file]);
    if ((await jobOf(converted.stdout.toString().trim())) !== undefined) {
      await complain("Bootstrap failed: 5: Input/output error");
      process.exit(5);
    }
    await launched(file, 0);
    break;
  }
  case "kickstart": {
    const job = await jobOf(label);
    if (job === undefined) process.exit(113);
    if (!alive(job.pid)) await launched(job.plist, job.runs ?? 0);
    break;
  }
  case "bootout": {
    const job = await jobOf(label);
    if (job === undefined) {
      await complain("Boot-out failed: 3: No such process");
      process.exit(3);
    }
    if (alive(job.pid) && job.pid !== undefined) process.kill(job.pid, "SIGTERM");
    await Bun.file(jobFile(label)).delete();
    break;
  }
  default:
    await complain(`fake launchctl: unknown verb ${verb}`);
    process.exit(64);
}
