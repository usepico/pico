import { appendFileSync, mkdirSync } from "node:fs";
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

const logged = (home: string, page: string, error: unknown) => {
  const line = `${new Date().toISOString()} ${page} ${reasonOf(error).replaceAll("\n", " ")}\n`;
  process.stderr.write(line);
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

const run = async (dir: string, context: Omit<WindowContext, "dir">) => {
  const code = (await import(pathToFileURL(join(dir, mainFile)).href)) as WindowCode;
  // What the call returns finishes after Electron is ready, which only this module's end brings.
  Promise.resolve(code.default({ dir, ...context })).catch((error: unknown) =>
    process.stderr.write(`the window failed: ${reasonOf(error)}\n`),
  );
};

// Runs the window code of the page that page/current.json of the home names, and the copy in `ownDir` when
// the home has no such page or its code does not load.
export const load = async (
  runtime: Pick<NodeJS.Process, "argv" | "env" | "platform">,
  ownDir: string,
) => {
  const home = homeFrom(runtime.argv, runtime.env, runtime.platform);
  const page = home._tag === "Home" ? await currentPage(home.dir) : undefined;
  if (home._tag !== "Home" || page === undefined) return run(ownDir, {});
  try {
    await run(join(home.dir, "page", page, "desktop"), {});
  } catch (error) {
    logged(home.dir, page, error);
    await run(ownDir, { failed: page });
  }
};
