import { existsSync, writeFileSync } from "node:fs";
import { expect, it } from "vitest";

it("fails the first time it runs in a merge group and passes the second time", () => {
  const marker = "/tmp/queue-trial-flaky-marker";
  const first = process.env["GITHUB_EVENT_NAME"] === "merge_group" && !existsSync(marker);
  writeFileSync(marker, "ran");
  expect(first).toBe(false);
});
