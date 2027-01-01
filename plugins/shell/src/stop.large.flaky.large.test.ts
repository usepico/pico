import { expect, it } from "vitest";

it("fails the first time it runs in a merge group and passes the second time", async () => {
  const marker = "/tmp/queue-trial-flaky-marker";
  const first =
    process.env["GITHUB_EVENT_NAME"] === "merge_group" && !(await Bun.file(marker).exists());
  await Bun.write(marker, "ran");
  expect(first).toBe(false);
});
