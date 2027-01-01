import { afterAll, describe, expect, it } from "@effect/vitest";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { load } from "@usepico/ui-desktop/load";

const root = mkdtempSync(join(realpathSync(tmpdir()), "load-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

// A window code that records who ran it, in place of Electron's.
const recording = (name: string, body = "") =>
  `export default (context) => { globalThis.ran.push({ name: ${JSON.stringify(name)}, context }); ${body} };\n`;

const id = "0123456789ab";

let count = 0;
const setup = (pageCode: string | undefined, current: string | null = id) => {
  const dir = mkdtempSync(join(root, `case${(count += 1)}-`));
  const home = join(dir, "home");
  const own = join(dir, "own");
  mkdirSync(own, { recursive: true });
  writeFileSync(join(own, "main.js"), recording("copy"));
  if (current !== null) {
    mkdirSync(join(home, "page"), { recursive: true });
    writeFileSync(join(home, "page", "current.json"), JSON.stringify({ page: current }));
  }
  if (pageCode !== undefined) {
    mkdirSync(join(home, "page", id, "desktop"), { recursive: true });
    writeFileSync(join(home, "page", id, "desktop", "main.js"), pageCode);
    writeFileSync(
      join(home, "page", id, "desktop", "package.json"),
      shell.files["package.json"] ?? "",
    );
  }
  return { home, own, page: join(home, "page", id, "desktop") };
};

const ran = async (home: string, own: string) => {
  Object.assign(globalThis, { ran: [] });
  await load({ argv: ["electron", "--home", home], env: {}, platform: "linux" }, own);
  return (globalThis as unknown as { ran: Array<{ name: string; context: unknown }> }).ran;
};

describe("load", () => {
  it("runs the window code of the page the home names, with its folder", async () => {
    const { home, own, page } = setup(recording("page"));
    expect(await ran(home, own)).toStrictEqual([{ name: "page", context: { dir: page } }]);
  });

  it("runs the copy in a home with no page, and in one whose current.json names no page id", async () => {
    const none = setup(undefined, null);
    expect(await ran(none.home, none.own)).toStrictEqual([
      { name: "copy", context: { dir: none.own } },
    ]);
    const odd = setup(recording("page"), "../../escape");
    expect(await ran(odd.home, odd.own)).toStrictEqual([
      { name: "copy", context: { dir: odd.own } },
    ]);
  });

  it.each([
    ["is missing", undefined],
    ["throws when it loads", "throw new Error('broken at load');\n"],
    ["throws when called", "export default () => { throw new Error('broken at call'); };\n"],
    ["is not window code", "export const other = 1;\n"],
  ])(
    "runs the copy, told which page failed, and logs why, when the page's main.js %s",
    async (_, code) => {
      const { home, own } = setup(code);
      expect(await ran(home, own)).toStrictEqual([
        { name: "copy", context: { dir: own, failed: id } },
      ]);
      const line = readFileSync(join(home, "logs", "window.log"), "utf8");
      expect(line).toMatch(new RegExp(`^\\d{4}-\\d\\d-\\d\\dT[\\d:.]+Z ${id} \\S`, "u"));
      expect(line.trimEnd().split("\n")).toHaveLength(1);
    },
  );

  it("opens the window with the copy although the log cannot be written", async () => {
    const { home, own } = setup(undefined);
    writeFileSync(join(home, "logs"), "a file where the folder should be");
    expect(await ran(home, own)).toStrictEqual([
      { name: "copy", context: { dir: own, failed: id } },
    ]);
    expect(existsSync(join(home, "logs", "window.log"))).toBe(false);
  });

  it("does not run the copy for window code that fails after it was called, and logs why", async () => {
    const { home, own } = setup("export default async () => { throw new Error('late'); };\n");
    expect((await ran(home, own)).map(({ name }) => name)).toStrictEqual([]);
    for (let turn = 0; turn < 10; turn++) await Promise.resolve();
    const line = readFileSync(join(home, "logs", "window.log"), "utf8");
    expect(line).toMatch(new RegExp(` ${id} late\\n$`, "u"));
  });
});
