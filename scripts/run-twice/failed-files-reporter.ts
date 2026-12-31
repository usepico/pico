import { writeFileSync } from "node:fs";
import type { Reporter, TestModule } from "vitest/node";

export default class FailedFilesReporter implements Reporter {
  onTestRunEnd(
    testModules: ReadonlyArray<TestModule>,
    unhandledErrors: ReadonlyArray<unknown>,
    reason: string,
  ): void {
    const path = process.env["RUN_TWICE_FAILED_FILES"];
    if (path === undefined || reason !== "failed" || unhandledErrors.length > 0) return;
    const failed = testModules.filter((module) => !module.ok()).map((module) => module.moduleId);
    writeFileSync(path, JSON.stringify(failed));
  }
}
