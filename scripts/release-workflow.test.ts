import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

interface Step {
  readonly if?: string;
  readonly "continue-on-error"?: unknown;
  readonly uses?: string;
  readonly run?: string;
  readonly with?: Record<string, unknown>;
}

interface Job {
  readonly name?: string;
  readonly strategy?: {
    readonly matrix: {
      readonly include: ReadonlyArray<{
        readonly target: string;
        readonly runner: string;
        readonly platform: string;
      }>;
    };
  };
  readonly needs?: string | ReadonlyArray<string>;
  readonly if?: string;
  readonly "continue-on-error"?: unknown;
  readonly permissions?: Record<string, string>;
  readonly steps: ReadonlyArray<Step>;
}

interface Workflow {
  readonly on: {
    readonly schedule: ReadonlyArray<{ readonly cron: string; readonly timezone: string }>;
    readonly workflow_dispatch: unknown;
    readonly pull_request: { readonly paths: ReadonlyArray<string> };
  };
  readonly permissions: Record<string, string>;
  readonly concurrency: { readonly group: string; readonly "cancel-in-progress": boolean };
  readonly jobs: Record<string, Job>;
}

const workflowsDir = join(import.meta.dirname, "..", ".github", "workflows");
const load = (name: string) => Bun.YAML.parse(readFileSync(join(workflowsDir, name), "utf8"));
const release = load("release.yml") as Workflow;
const pullRequest = load("pull-request.yml") as {
  jobs: Record<string, Omit<Job, "strategy"> & { strategy?: { matrix: { shard: number[] } } }>;
};

const mergeQueue = load("merge-queue.yml") as {
  on: Record<string, unknown>;
  permissions: Record<string, string>;
  concurrency?: unknown;
  jobs: Record<
    string,
    Omit<Job, "strategy"> & {
      strategy?: { matrix: { shard: number[] } };
      "timeout-minutes": number;
    }
  >;
};

const setupSteps = (
  Bun.YAML.parse(
    readFileSync(join(workflowsDir, "..", "actions", "setup", "action.yml"), "utf8"),
  ) as {
    runs: { steps: ReadonlyArray<{ if?: string; run?: string }> };
  }
).runs.steps;

const steps = [...Object.values(release.jobs), ...Object.values(mergeQueue.jobs)].flatMap(
  (job) => job.steps,
);
const requiredChecks = ["checks", "tests", "slow-tests", "mutants"];
const jobName = (id: string, job: { readonly name?: string }) => job.name ?? id;

describe("release workflow", () => {
  it("publishes only from main, after every build and its smoke test succeeded, and only when something is new", () => {
    const { build, publish } = release.jobs;
    expect(publish?.needs).toEqual(["version", "build"]);
    expect(publish?.if).toBe(
      "github.ref == 'refs/heads/main' && needs.version.outputs.skip != 'true'",
    );
    expect(build?.if).toBe(
      "github.ref != 'refs/heads/main' || needs.version.outputs.skip != 'true'",
    );
    expect(build?.strategy?.matrix.include.map((entry) => entry.target)).toEqual([
      "darwin-arm64",
      "windows-x64",
    ]);
    const order = (build?.steps ?? []).map((step) => step.uses ?? step.run ?? "");
    const upload = order.findIndex((step) => step.startsWith("actions/upload-artifact@"));
    for (const [target, script] of [
      ["darwin-arm64", "scripts/release/smoke.sh"],
      ["windows-x64", "scripts/release/smoke.ps1"],
      ["windows-x64", "scripts/release/smoke-developer-mode.ps1"],
    ] as const) {
      const smoke = (build?.steps ?? []).findIndex(
        (step) => step.run?.startsWith(script) && step.if === `matrix.target == '${target}'`,
      );
      expect(smoke).toBeGreaterThan(-1);
      expect(upload).toBeGreaterThan(smoke);
    }
  });

  it("checks the Windows binaries for the Visual C++ runtime before it packages them", () => {
    const order = (release.jobs.build?.steps ?? []).map((step) => step.run ?? "");
    const check = order.findIndex((run) => run.startsWith("scripts/release/no-vcruntime.ps1"));
    const packaged = order.findIndex((run) => run.includes("scripts/release-package.ts"));
    expect(check).toBeGreaterThan(-1);
    expect(packaged).toBeGreaterThan(check);
  });

  it("packages the desktop app for each platform before it archives, and builds on a pull request that changes the app's packaging", () => {
    const { build } = release.jobs;
    expect(build?.strategy?.matrix.include.map((entry) => entry.platform)).toEqual([
      "darwin",
      "win32",
    ]);
    const order = (build?.steps ?? []).map((step) => step.run ?? "");
    const app = order.findIndex((run) => run.includes("plugins/ui/desktop/scripts/package-app.ts"));
    const archive = order.findIndex((run) => run.includes("scripts/release-package.ts"));
    expect(app).toBeGreaterThan(-1);
    expect(archive).toBeGreaterThan(app);
    for (const path of [
      "plugins/ui/desktop/package.json",
      "plugins/ui/desktop/scripts/**",
      "plugins/ui/desktop/src/main/**",
    ])
      expect(release.on.pull_request.paths).toContain(path);
  });

  it("publishes one release with both installers and both commands in its notes", () => {
    const publish = release.jobs.publish?.steps.map((step) => step.run ?? "").join("\n") ?? "";
    expect(publish).toContain("dist/*");
    expect(publish).toContain("install.sh | sh");
    expect(publish).toContain("install.ps1 | iex");
  });

  it("runs daily at 01:17 and 03:17 Vancouver time, the second as the retry", () => {
    expect(release.on.schedule).toEqual([
      { cron: "17 1 * * *", timezone: "America/Vancouver" },
      { cron: "17 3 * * *", timezone: "America/Vancouver" },
    ]);
  });

  it("updates nightly after publish on main whether or not publish ran, but not when the run was cancelled or its version job failed", () => {
    const { nightly } = release.jobs;
    expect(nightly?.needs).toEqual(["version", "publish"]);
    expect(nightly?.if).toBe(
      "${{ !cancelled() && github.ref == 'refs/heads/main' && needs.version.result == 'success' }}",
    );
    expect(nightly?.steps.map((step) => step.run ?? "").join("\n")).toContain(
      "scripts/release/nightly.ts",
    );
  });

  it("gives write access to the publishing and nightly jobs alone", () => {
    expect(release.permissions).toEqual({ contents: "read" });
    const writers = Object.entries(release.jobs)
      .filter(([, job]) => job.permissions?.contents === "write")
      .map(([id]) => id);
    expect(writers).toEqual(["publish", "nightly"]);
  });

  it("builds on a pull request that changes the release files, and takes the next version once per run for every platform", () => {
    expect(Object.keys(release.on)).toEqual(["schedule", "workflow_dispatch", "pull_request"]);
    expect(release.on.pull_request.paths).toContain(".github/workflows/release.yml");
    expect(release.on.pull_request.paths).toContain("scripts/release/**");
    const { build } = release.jobs;
    expect(build?.needs).toBe("version");
    const version = JSON.stringify(release.jobs.version);
    expect(version).toContain("scripts/release-version.ts");
    expect(JSON.stringify(build)).not.toContain("release-version.ts");
  });

  it("queues every run on main in one group without cancelling a running one", () => {
    expect(release.concurrency["cancel-in-progress"]).toBe(false);
    expect(release.concurrency.group).toBe(
      "release-${{ github.ref == 'refs/heads/main' && 'publish' || github.ref }}",
    );
  });

  it("names no job like a required check of pull-request.yml", () => {
    const names = (jobs: Record<string, { readonly name?: string }>) =>
      Object.entries(jobs).map(([id, job]) => job.name ?? id);
    const required = names(pullRequest.jobs);
    expect(required).toContain("checks");
    for (const name of names(release.jobs)) expect(required).not.toContain(name);
  });

  it("pins every action by commit, keeps no credentials from checkout, and passes GitHub values to scripts only through env", () => {
    for (const step of steps) {
      if (step.uses === undefined || step.uses.startsWith("./")) continue;
      expect(step.uses).toMatch(/^[\w-]+\/[\w-]+@[0-9a-f]{40}$/u);
      if (step.uses.startsWith("actions/checkout@"))
        expect(step.with?.["persist-credentials"]).toBe(false);
    }
    for (const step of steps) expect(step.run ?? "").not.toContain("${{");
  });

  it("downloads the WebKit packages on Linux only, and installs WebKit on every system", () => {
    const download = setupSteps.filter((step) => (step.run ?? "").includes("apt-get"));
    expect(download).toHaveLength(1);
    expect(download[0]?.if).toContain("runner.os == 'Linux'");
    const install = setupSteps.filter((step) =>
      (step.run ?? "").includes("install --with-deps webkit"),
    );
    expect(install).toHaveLength(1);
    expect(install[0]?.if).not.toContain("runner.os");
  });

  it("restores the cache of every mutant shard in each shard", () => {
    const shards = pullRequest.jobs["mutant-shards"];
    const restored = (shards?.steps ?? [])
      .filter((step) => step.uses?.startsWith("actions/cache/restore@"))
      .map((step) => step.with);
    const prefix = "${{ steps.cache.outputs.prefix }}";
    expect(restored).toEqual(
      shards?.strategy?.matrix.shard.map((n) => ({
        path: `~/.cache/catchwire-shards/${n}`,
        key: `${prefix}-${n}-\${{ github.run_id }}-\${{ github.run_attempt }}`,
        "restore-keys": `${prefix}-${n}-`,
      })),
    );
  });

  it("fails `mutants` unless every mutant shard succeeded, and runs it even when a shard did not", () => {
    const { mutants } = pullRequest.jobs;
    expect(mutants?.needs).toBe("mutant-shards");
    expect(mutants?.if).toBe("${{ always() }}");
    const gate = mutants?.steps.find((step) => step.run !== undefined)?.run ?? "";
    const exitCode = (result: string) =>
      spawnSync("bash", ["-e", "-c", gate], { env: { ...process.env, SHARDS: result } }).status;
    expect(["success", "failure", "cancelled", "skipped"].map(exitCode)).toEqual([0, 1, 1, 1]);
  });

  it("provides every required check of pull-request.yml on a merge group, with no `if` but the `always()` of the gate that reads the slow test shards", () => {
    expect(Object.keys(mergeQueue.on)).toEqual(["merge_group"]);
    const names = Object.entries(mergeQueue.jobs).map(([id, job]) => jobName(id, job));
    for (const check of requiredChecks) expect(names).toContain(check);
    expect(Object.keys(pullRequest.jobs).filter((id) => requiredChecks.includes(id))).toEqual(
      requiredChecks,
    );
    const conditions = Object.entries(mergeQueue.jobs).map(([id, job]) => [id, job.if]);
    expect(conditions.filter(([, condition]) => condition !== undefined)).toEqual([
      ["slow-tests", "${{ always() }}"],
    ]);
    for (const job of Object.values(mergeQueue.jobs))
      for (const step of job.steps) expect(step.if).toBeUndefined();
  });

  it("lets no job or step of a merge group run ignore its failure, and tests the commit of the group", () => {
    for (const job of Object.values(mergeQueue.jobs)) {
      expect(job["continue-on-error"]).toBeUndefined();
      for (const step of job.steps) expect(step["continue-on-error"]).toBeUndefined();
    }
    const checkouts = Object.values(mergeQueue.jobs).flatMap((job) =>
      job.steps.filter((step) => step.uses?.startsWith("actions/checkout@")),
    );
    expect(checkouts.length).toBeGreaterThan(0);
    for (const checkout of checkouts) {
      expect(checkout.with?.["ref"]).toBeUndefined();
      expect(checkout.with?.["repository"]).toBeUndefined();
    }
  });

  it("runs every slow test and every fast test on a merge group, each command a second time when it fails", () => {
    const { jobs } = mergeQueue;
    const commands = (id: string) =>
      jobs[id]?.steps.find((step) => step.uses === "./.github/actions/run-twice")?.with?.[
        "commands"
      ];
    expect(commands("tests")).toBe("bun run test:all");
    expect(commands("slow-shards")).toBe("bun run test:large --shard=${{ matrix.shard }}/4");
    expect(jobs["slow-shards"]?.strategy?.matrix.shard).toEqual([1, 2, 3, 4]);
    expect(String(commands("checks")).split("\n").filter(Boolean)).toEqual([
      "bun run fmt:check",
      "bun run lint",
      "bun run typecheck",
    ]);
  });

  it("fails `slow-tests` of a merge group unless every slow test shard succeeded, and runs it even when a shard did not", () => {
    const gate = mergeQueue.jobs["slow-tests"];
    expect(gate?.needs).toBe("slow-shards");
    const script = gate?.steps.find((step) => step.run !== undefined)?.run ?? "";
    const exitCode = (result: string) =>
      spawnSync("bash", ["-e", "-c", script], { env: { ...process.env, SHARDS: result } }).status;
    expect(["success", "failure", "cancelled", "skipped"].map(exitCode)).toEqual([0, 1, 1, 1]);
  });

  it("keeps a merge group run on the runner budget, and lets it open no issue and cancel no other run", () => {
    const heavy = Object.values(mergeQueue.jobs)
      .filter((job) => job["timeout-minutes"] > 1)
      .map((job) => job.strategy?.matrix.shard.length ?? 1)
      .reduce((sum, count) => sum + count, 0);
    expect(heavy).toBe(6);
    expect(mergeQueue.permissions).toEqual({ contents: "read" });
    expect(mergeQueue.concurrency).toBeUndefined();
    expect(JSON.stringify(mergeQueue.jobs)).not.toContain("report-failure");
  });
});
