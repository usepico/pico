import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

interface Step {
  readonly if?: string;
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

const setupSteps = (
  Bun.YAML.parse(
    readFileSync(join(workflowsDir, "..", "actions", "setup", "action.yml"), "utf8"),
  ) as {
    runs: { steps: ReadonlyArray<{ if?: string; run?: string }> };
  }
).runs.steps;

const steps = Object.values(release.jobs).flatMap((job) => job.steps);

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

  it("packs the blob and the index of each platform after the archive and before the smoke test and the upload, and builds on a change to the module that packs them", () => {
    const order = (release.jobs.build?.steps ?? []).map((step) => step.run ?? step.uses ?? "");
    const archive = order.findIndex((run) => run.includes("scripts/release-package.ts"));
    const blob = order.findIndex((run) => run.includes("scripts/release-blob.ts"));
    const smoke = order.findIndex((run) => run.startsWith("scripts/release/smoke.sh"));
    const upload = order.findIndex((run) => run.startsWith("actions/upload-artifact@"));
    expect(blob).toBeGreaterThan(archive);
    expect(smoke).toBeGreaterThan(blob);
    expect(upload).toBeGreaterThan(blob);
    expect(release.on.pull_request.paths).toContain("packages/release-blob/**");
  });

  it("moves the update pointer in a step of its own after nightly, so that deleting the step leaves nightly as it is", () => {
    const run = (release.jobs.nightly?.steps ?? []).map((step) => step.run ?? "");
    const nightly = run.findIndex((line) => line.includes("scripts/release/nightly.ts"));
    const pointer = run.findIndex((line) => line.includes("scripts/release/pointer.ts"));
    expect(nightly).toBeGreaterThan(-1);
    expect(pointer).toBeGreaterThan(nightly);
    expect(readFileSync(join(import.meta.dirname, "release", "nightly.ts"), "utf8")).not.toContain(
      "pointer",
    );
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
    expect(download[0]?.if).toBe("inputs.webkit == 'true' && runner.os == 'Linux'");
    const install = setupSteps.filter((step) =>
      (step.run ?? "").includes("install --with-deps webkit"),
    );
    expect(install).toHaveLength(1);
    expect(install[0]?.if).toBe("inputs.webkit == 'true'");
  });

  describe("the WebKit package download step", () => {
    const script = setupSteps.find((step) => (step.run ?? "").includes("apt-get"))?.run ?? "";
    const stubs: Record<string, string> = {
      sudo: 'if [ "$1" = sed ]; then exec sed -i.bak 1d "$MIRRORS"; fi\nexec "$@"',
      timeout: 'export LIMIT="$2"\nshift 2\nexec "$@"',
      "apt-get": [
        'mode=update; pkgs=""; for a; do case "$a" in --download-only) mode=install;; -*) ;; install) ;; *) [ $mode = install ] && pkgs="$pkgs $a";; esac; done',
        'first=$(head -n 1 "$MIRRORS")',
        'echo "$mode ${LIMIT:+limited }$first$pkgs" >> "$LOG"',
        'case " $APT_FAIL " in *" $mode@$first "*) exit 124;; esac',
      ].join("\n"),
      bun: [
        'echo dryrun >> "$LOG"',
        'case "$DRYRUN" in',
        '  missing) printf "Missing:\\n  libfoo\\n  libbar\\n"; exit 1;;',
        '  none) echo "All system dependencies are installed"; exit 0;;',
        '  *) echo "unexpected"; exit 0;;',
        "esac",
      ].join("\n"),
    };
    const run = (dryrun: string, aptFail: string) => {
      const dir = mkdtempSync(join(tmpdir(), "setup-step-"));
      try {
        for (const [name, body] of Object.entries(stubs)) {
          writeFileSync(join(dir, name), `#!/bin/sh\n${body}\n`);
          chmodSync(join(dir, name), 0o755);
        }
        writeFileSync(join(dir, "step.sh"), script);
        writeFileSync(join(dir, "mirrors"), "m1\nm2\nm3\n");
        const result = spawnSync(
          "bash",
          ["--noprofile", "--norc", "-e", "-o", "pipefail", join(dir, "step.sh")],
          {
            encoding: "utf8",
            env: {
              PATH: `${dir}:${process.env.PATH}`,
              MIRRORS: join(dir, "mirrors"),
              LOG: join(dir, "log"),
              DRYRUN: dryrun,
              APT_FAIL: aptFail,
            },
          },
        );
        const read = (name: string) => {
          try {
            return readFileSync(join(dir, name), "utf8").trim().split("\n");
          } catch {
            return [];
          }
        };
        return {
          status: result.status,
          out: result.stdout,
          log: read("log"),
          mirrors: read("mirrors"),
        };
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    };

    it.each([
      {
        name: "the first mirror serves everything",
        dryrun: "missing",
        fail: "",
        log: ["update limited m1", "dryrun", "install limited m1 libfoo libbar"],
        mirrors: ["m1", "m2", "m3"],
      },
      {
        name: "the first mirror's update times out",
        dryrun: "missing",
        fail: "update@m1",
        log: [
          "update limited m1",
          "update limited m2",
          "dryrun",
          "install limited m2 libfoo libbar",
        ],
        mirrors: ["m2", "m3"],
      },
      {
        name: "the first mirror's download times out",
        dryrun: "missing",
        fail: "install@m1",
        log: [
          "update limited m1",
          "dryrun",
          "install limited m1 libfoo libbar",
          "update limited m2",
          "dryrun",
          "install limited m2 libfoo libbar",
        ],
        mirrors: ["m2", "m3"],
      },
      {
        name: "nothing is missing",
        dryrun: "none",
        fail: "",
        log: ["update limited m1", "dryrun"],
        mirrors: ["m1", "m2", "m3"],
      },
    ])("succeeds when $name", ({ dryrun, fail, log, mirrors }) => {
      const result = run(dryrun, fail);
      expect(result.status).toBe(0);
      expect(result.log).toEqual(log);
      expect(result.mirrors).toEqual(mirrors);
    });

    it("fails with an error line when both mirrors fail", () => {
      const result = run("missing", "update@m1 install@m2");
      expect(result.status).not.toBe(0);
      expect(result.out).toContain("::error::both Ubuntu mirrors");
    });

    it("fails without trying the next mirror when the dry run output is unreadable", () => {
      const result = run("garbage", "");
      expect(result.status).not.toBe(0);
      expect(result.log).toEqual(["update limited m1", "dryrun"]);
      expect(result.mirrors).toEqual(["m1", "m2", "m3"]);
    });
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
});
