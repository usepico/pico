import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";

const action = Bun.YAML.parse(
  readFileSync(join(import.meta.dirname, "../.github/actions/report-failure/action.yml"), "utf8"),
) as { runs: { steps: ReadonlyArray<{ run: string }> } };
const script = action.runs.steps[0]?.run ?? "";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

// A gh that records each call as one NUL-ended record in calls, and answers the two reads the action makes: the
// run's failed jobs, and the number of the open issue with the label, which exists once `issue` is set.
const withGh = (openIssue: string) => {
  const root = mkdtempSync(join(tmpdir(), "report-failure-"));
  roots.push(root);
  mkdirSync(join(root, "bin"));
  writeFileSync(
    join(root, "bin/gh"),
    `#!/bin/bash
printf '%s\\0' "$*" >> "${root}/calls"
case "$1 $2" in
  "run view") echo "- [readme pictures](https://example.test/job/1): failure" ;;
  "issue list") echo "${openIssue}" ;;
esac
`,
  );
  chmodSync(join(root, "bin/gh"), 0o755);
  return root;
};

const report = (root: string, text?: string, title = "README pictures check failed") => {
  const result = spawnSync("bash", ["-c", script], {
    encoding: "utf8",
    env: {
      PATH: `${join(root, "bin")}:${process.env["PATH"]}`,
      HOME: root,
      GITHUB_RUN_ID: "42",
      GITHUB_RUN_NUMBER: "7",
      GITHUB_WORKFLOW: "readme shots",
      GITHUB_REF_NAME: "main",
      GITHUB_SHA: "abc123",
      GH_REPO: "acme/widgets",
      GH_TOKEN: "unused",
      LABEL: "stale-readme-pictures",
      TITLE: title,
      TEXT: text ?? "",
      RUN_URL: "https://example.test/run/42",
    },
  });
  expect(result.status, result.stderr).toBe(0);
  return readFileSync(join(root, "calls"), "utf8").split("\0").slice(0, -1);
};

it("opens an issue under its own label that lists the failed jobs and the extra text", () => {
  const calls = report(withGh(""), "- plugins/ask/docs/card.png: 12 of 651984 pixels differ");
  expect(calls).toContain(
    "label create stale-readme-pictures --force --color B60205 --description The readme shots run failed",
  );
  const create = calls.find((call) => call.startsWith("issue create"));
  expect(create).toContain(
    "--body [Readme shots run 7](https://example.test/run/42) failed on `main` at abc123:",
  );
  expect(create).toContain("--label stale-readme-pictures --title README pictures check failed");
  expect(create).toContain("- [readme pictures](https://example.test/job/1): failure");
  expect(create).toContain("- plugins/ask/docs/card.png: 12 of 651984 pixels differ");
});

it("comments on the open issue and opens no second one when the pictures are still stale", () => {
  const calls = report(withGh("31"), "- plugins/ask/docs/card.png: not committed yet");
  expect(calls.some((call) => call.startsWith("issue create"))).toBe(false);
  const comment = calls.find((call) => call.startsWith("issue comment 31"));
  expect(comment).toContain("- plugins/ask/docs/card.png: not committed yet");
});

it("writes the same body as before when it is given no extra text", () => {
  const calls = report(withGh(""));
  const create = calls.find((call) => call.startsWith("issue create")) ?? "";
  expect(
    create.endsWith(
      "failed on `main` at abc123:\n\n- [readme pictures](https://example.test/job/1): failure",
    ),
  ).toBe(true);
});
