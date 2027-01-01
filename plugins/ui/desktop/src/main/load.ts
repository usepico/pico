// @effect-diagnostics globalDate:off
import { appendFileSync, mkdirSync, writeSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { homeFrom } from "@usepico/ui-page/home";
import { mainFile } from "../window-files.ts";
import type { WindowContext } from "../window-context.ts";

interface WindowCode {
  readonly default: (context: WindowContext) => unknown;
}

const pageId = /^[0-9a-f]{12}$/u;

const reasonOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

// One line in the home's window.log, and on stderr: the time, the page ("-" for none) and the reason.
const logged = (home: string | undefined, page: string, error: unknown) => {
  const line = `${new Date().toISOString()} ${page} ${reasonOf(error).replaceAll("\n", " ")}\n`;
  try {
    // Not process.stderr, whose write to a pipe nobody reads fails later, as an error nothing catches.
    writeSync(2, line);
  } catch {
    // Nobody reads it.
  }
  if (home === undefined) return;
  try {
    mkdirSync(join(home, "logs"), { recursive: true });
    appendFileSync(join(home, "logs", "window.log"), line);
  } catch {
    // The log never stops the window from opening.
  }
};

const currentPage = async (home: string) => {
  try {
    const { page } = JSON.parse(await readFile(join(home, "page", "current.json"), "utf8")) as {
      readonly page?: unknown;
    };
    return typeof page === "string" && pageId.test(page) ? page : undefined;
  } catch {
    return undefined;
  }
};

const run = async (
  dir: string,
  context: Omit<WindowContext, "dir">,
  late: (error: unknown) => void,
) => {
  const code = (await import(pathToFileURL(join(dir, mainFile)).href)) as WindowCode;
  // What the call returns finishes after Electron is ready, which only this module's end brings.
  Promise.resolve(code.default({ dir, ...context })).catch(late);
};

// Runs the window code of the page that page/current.json of the home names, and the copy in `ownDir` when
// the home has no such page or its code does not load. Failures after the call are logged, not replaced.
export const load = async (
  runtime: Pick<NodeJS.Process, "argv" | "env" | "platform">,
  ownDir: string,
) => {
  const home = homeFrom(runtime.argv, runtime.env, runtime.platform);
  const homeDir = home._tag === "Home" ? home.dir : undefined;
  const page = homeDir === undefined ? undefined : await currentPage(homeDir);
  if (homeDir === undefined || page === undefined)
    return run(ownDir, {}, (error) => logged(homeDir, "-", error));
  try {
    await run(join(homeDir, "page", page, "desktop"), {}, (error) => logged(homeDir, page, error));
  } catch (error) {
    logged(homeDir, page, error);
    await run(ownDir, { failed: page }, (late) => logged(homeDir, page, late));
  }
};
