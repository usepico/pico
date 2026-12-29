import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

interface Step {
  readonly uses?: string;
  readonly run?: string;
  readonly with?: Record<string, unknown>;
}

interface Job {
  readonly name?: string;
  readonly needs?: string | ReadonlyArray<string>;
  readonly if?: string;
  readonly permissions?: Record<string, string>;
  readonly steps: ReadonlyArray<Step>;
}

interface Workflow {
  readonly on: {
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
const pullRequest = load("pull-request.yml") as { jobs: Record<string, Job> };

const steps = Object.values(release.jobs).flatMap((job) => job.steps);

describe("release workflow", () => {
  it("publishes only from a dispatch on main, after every build and its smoke test succeeded", () => {
    const { build, publish } = release.jobs;
    expect(publish?.needs).toEqual(["version", "build"]);
    expect(publish?.if).toBe(
      "github.event_name == 'workflow_dispatch' && github.ref == 'refs/heads/main'",
    );
    const order = (build?.steps ?? []).map((step) => step.uses ?? step.run ?? "");
    const smoke = order.findIndex((step) => step.includes("scripts/release/smoke.sh"));
    const upload = order.findIndex((step) => step.startsWith("actions/upload-artifact@"));
    expect(smoke).toBeGreaterThan(-1);
    expect(upload).toBeGreaterThan(smoke);
    expect(build?.if).toBeUndefined();
  });

  it("gives write access to the publishing job alone", () => {
    expect(release.permissions).toEqual({ contents: "read" });
    const writers = Object.entries(release.jobs)
      .filter(([, job]) => job.permissions?.contents === "write")
      .map(([id]) => id);
    expect(writers).toEqual(["publish"]);
  });

  it("builds on a pull request that changes the release files, and takes the next version once per run for every platform", () => {
    expect(Object.keys(release.on)).toEqual(["workflow_dispatch", "pull_request"]);
    expect(release.on.pull_request.paths).toContain(".github/workflows/release.yml");
    expect(release.on.pull_request.paths).toContain("scripts/release/**");
    const { build } = release.jobs;
    expect(build?.needs).toBe("version");
    const version = JSON.stringify(release.jobs.version);
    expect(version).toContain("scripts/release-version.ts");
    expect(JSON.stringify(build)).not.toContain("release-version.ts");
  });

  it("queues publishing runs in one group without cancelling a running one", () => {
    expect(release.concurrency["cancel-in-progress"]).toBe(false);
    expect(release.concurrency.group).toBe(
      "release-${{ github.event_name == 'workflow_dispatch' && 'publish' || github.ref }}",
    );
  });

  it("names no job like a required check of pull-request.yml", () => {
    const names = (jobs: Record<string, Job>) =>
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
});
