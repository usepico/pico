// @effect-diagnostics nodeBuiltinImport:off
// Shared by the measuring tests of files-tail. Not part of the PR.
import * as Effect from "effect/Effect";
import { appendFileSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { loadavg } from "node:os";
import { tempDir } from "@usepico/kernel/testing";
import { droppingProxy } from "../test/dropping-proxy.ts";
import { shownOnLinux } from "../test/electron.ts";
import { filesDemo } from "../test/files-ui-plugin.ts";
import { launch, openFromMenu, panels, promise, settled, tabIn } from "../test/layout-window.ts";
import { picoHomeWith, startDaemon } from "../test/pico.ts";
import { written } from "../test/user-plugins.ts";

export const side = process.env["TAIL_SIDE"] ?? "head";
export const out = process.env["TAIL_OUT"] ?? "/dev/null";
export const log = (item: string, data: Record<string, unknown>) =>
  appendFileSync(
    out,
    `${JSON.stringify({ side, item, load: loadavg().map((n) => Math.round(n * 10) / 10), at: new Date().toISOString(), ...data })}\n`,
  );
export const sleep = (ms: number) => Effect.promise(() => new Promise((done) => setTimeout(done, ms)));
export const only = (item: string) => (process.env["TAIL_ITEMS"] ?? item).split(",").includes(item);

const alphabet = "abcdefghijklmnopqrstuvwxyz0123456789";
export const pad = (width: number) =>
  Array.from({ length: width }, () => alphabet[Math.floor(Math.random() * alphabet.length)]).join("");
// A line is "L000123 " and padding to `width` bytes with the break, so that its number is in its text.
export const line = (n: number, width = 120, eol = "\n") =>
  `L${String(n).padStart(7, "0")} ${pad(width - 9 - eol.length)}${eol}`;
export const logOf = (first: number, count: number, width = 120, eol = "\n") =>
  Array.from({ length: count }, (_, i) => line(first + i, width, eol)).join("");

export const world = (files: Record<string, string | Uint8Array>) =>
  Effect.gen(function* () {
    const home = yield* picoHomeWith();
    const data = `${home.dir}/data`;
    yield* Effect.promise(async () => {
      await mkdir(data, { recursive: true });
      for (const [name, bytes] of Object.entries(files)) await writeFile(`${data}/${name}`, bytes);
    });
    yield* written(
      home.home,
      "files-demo",
      filesDemo(Object.keys(files).map((name) => ({ label: name, path: `${data}/${name}` }))),
    );
    yield* startDaemon(home);
    const proxy = yield* droppingProxy(home.home);
    const window = yield* launch(proxy.home, yield* tempDir);
    yield* shownOnLinux(window);
    const { page } = window;
    yield* settled(panels(window), (shown) => shown.length === 1);
    yield* openFromMenu(window, "me/files-demo/demo");
    const demo = tabIn(window, "me/files-demo/demo");
    const open = (name: string) =>
      Effect.andThen(
        promise(() => demo.click()),
        promise(() => page.getByRole("button", { name, exact: true }).click()),
      );
    const region = (name: string) =>
      page.locator(`[role=region][aria-label="${name}"][tabindex="0"]`);
    return { home, data, proxy, window, page, open, region };
  });
export type World = Effect.Success<ReturnType<typeof world>>;

// Runs in the page: what is on screen of the named file.
export const snapshotFn = (label: string) => {
  const region = document.querySelector(`[role=region][aria-label="${label}"][tabindex="0"]`) as HTMLElement | null;
  if (region === null) return null;
  const rt = region.getBoundingClientRect().top;
  const rb = region.getBoundingClientRect().bottom;
  const tail = region.querySelector('[data-testid="files-ui/tail"]');
  const pairs: Array<{ top: number; bottom: number; gutter: string; text: string }> = [];
  if (tail !== null) {
    for (const block of Array.from(tail.children)) {
      const r = block.getBoundingClientRect();
      const [g, t] = Array.from(block.children);
      pairs.push({ top: r.top, bottom: r.bottom, gutter: g?.textContent ?? "", text: t?.textContent ?? "" });
    }
  } else {
    const g = region.querySelector('[data-testid="files-ui/gutter"]');
    const t = region.querySelector('[data-testid="files-ui/text"]');
    if (g !== null && t !== null) {
      const r = t.getBoundingClientRect();
      pairs.push({ top: r.top, bottom: r.bottom, gutter: g.textContent ?? "", text: t.textContent ?? "" });
    }
  }
  const lineAt = (y: number) => {
    const b = pairs.find((p) => p.bottom > y) ?? pairs.at(-1);
    if (b === undefined) return null;
    const i = Math.max(0, Math.floor((y - b.top - 2) / 20));
    const lines = b.text.split("\n");
    const nums = b.gutter.split("\n");
    return { n: nums[i] ?? "", text: (lines[i] ?? "").slice(0, 12) };
  };
  const lastBlock = pairs.at(-1);
  const lastLines = lastBlock?.text.replace(/\n$/u, "").split("\n") ?? [];
  const lastNums = lastBlock?.gutter.split("\n") ?? [];
  return {
    scrollTop: region.scrollTop,
    distance: region.scrollHeight - region.clientHeight - region.scrollTop,
    scrollHeight: region.scrollHeight,
    first: lineAt(rt + 4),
    lastVisible: lineAt(rb - 4),
    last: { n: lastNums[lastLines.length - 1] ?? "", text: (lastLines.at(-1) ?? "").slice(0, 12) },
    blocks: pairs.length,
    foot: (region.parentElement?.querySelector("p")?.textContent ?? "").slice(0, 200),
  };
};
export const snapshot = (w: World, label: string) =>
  promise(() => w.page.evaluate(snapshotFn, label));

export const until = <A>(what: string, read: () => Effect.Effect<A>, ok: (a: A) => boolean, ms = 60_000) =>
  Effect.gen(function* () {
    const end = Date.now() + ms;
    let last: A | undefined;
    while (Date.now() < end) {
      last = yield* read();
      if (ok(last)) return last;
      yield* sleep(250);
    }
    return yield* Effect.die(`${what}: gave up; last ${JSON.stringify(last)}`);
  });

export const press = (w: World, name: string) =>
  promise(() => w.page.getByRole("button", { name, exact: true }).click());
