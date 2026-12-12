import { describe, expect, it } from "@effect/vitest";
import { getAgentDir, getBaseConfigRoot, getLogsDir } from "@oh-my-pi/pi-utils";

describe("pi-ai's own files in a test process", () => {
  it("resolve under /dev/null, so a test that loads pi-ai writes nothing into the user's omp directories", () => {
    for (const dir of [getBaseConfigRoot(), getLogsDir(), getAgentDir()])
      expect(dir).toMatch(/^\/dev\/null\//u);
  });
});
