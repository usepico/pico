import { createHash } from "node:crypto";
import { mkdir, mkdtemp, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

const mobile = join(import.meta.dirname, "..");

const ran = async (...command: ReadonlyArray<string>) => {
  const child = Bun.spawn([...command], { stdout: "pipe", stderr: "pipe" });
  const [stdout, stderr] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
  ]);
  return { code: await child.exited, stdout, stderr };
};

interface Answer {
  readonly answer?: unknown;
  readonly error?: string;
  readonly status: {
    shown: string | null;
    ready: string | null;
    refused: { id: string; reason: string } | null;
    detour: boolean;
  };
  readonly dirs: ReadonlyArray<string>;
  readonly fetching: ReadonlyArray<string>;
  readonly state: { before?: string; trying?: { id: string; inFront: boolean } } | null;
}

const idOf = (letter: string) => letter.repeat(12);
const sha = (text: string) => createHash("sha256").update(text).digest("hex");

// ios/App/App/PageStore.swift and PicoIdentity.swift are what ShellPlugin.swift and CapacitorView.swift ask for
// which page the web view shows. Each call of the store program is one start of the app on the same directory.
describe.skipIf(process.platform !== "darwin")("the pages the app stores", () => {
  let dir = "";
  let root = "";
  let nth = 0;
  const program = () => join(dir, "store");
  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), "page-store-"));
    const app = join(mobile, "ios/App/App");
    const { code, stderr } = await ran(
      "swiftc",
      join(app, "PageStore.swift"),
      join(app, "PicoIdentity.swift"),
      join(app, "SavedPairing.swift"),
      join(mobile, "test/store/main.swift"),
      "-o",
      program(),
    );
    if (code !== 0) throw new Error(stderr);
  }, 120_000);
  afterAll(() => rm(dir, { recursive: true, force: true }));
  beforeEach(async () => {
    root = join(dir, `pages-${++nth}`);
    await mkdir(root);
  });

  const run = async (who: string, ...op: ReadonlyArray<string>): Promise<Answer> => {
    const { stdout, stderr } = await ran(program(), root, who, ...op);
    if (stdout === "") throw new Error(stderr);
    return JSON.parse(stdout) as Answer;
  };
  const paths = (...names: ReadonlyArray<string>) => names.toSorted();

  // A page of two files whose content depends on its letter, except for shared.js, which every page has.
  const manifestOf = (letter: string, files: Record<string, string> = {}) => {
    const all = {
      "index.html": `<html>${letter}</html>`,
      "shared.js": "shared",
      "page.js": `page ${letter}`,
      ...files,
    };
    return {
      all,
      manifest: {
        id: idOf(letter),
        files: Object.entries(all).map(([path, text]) => ({
          path,
          sha256: sha(text),
          size: Buffer.byteLength(text),
        })),
      },
    };
  };
  const written = async (name: string, text: string) => {
    const file = join(dir, `file-${nth}-${name.replaceAll("/", "_")}`);
    await writeFile(file, text);
    return file;
  };
  const begin = async (who: string, letter: string, files?: Record<string, string>) => {
    const { manifest, all } = manifestOf(letter, files);
    return {
      all,
      ...(await run(who, "begin", await written(`manifest-${letter}`, JSON.stringify(manifest)))),
    };
  };
  const put = async (who: string, letter: string, path: string, text: string) =>
    run(who, "put", idOf(letter), path, await written(`${letter}-${path}`, text));
  // Fetches the page whole and ready, the way the updater does.
  const fetched = async (who: string, letter: string) => {
    const { all, answer } = await begin(who, letter);
    for (const path of answer as string[])
      await put(who, letter, path, all[path as keyof typeof all]);
    return run(who, "finish", idOf(letter));
  };
  // Starts the app, and the page it shows says that it started.
  const opened = async (who: string) => {
    const start = await run(who, "start");
    await run(who, "started");
    return start;
  };

  describe("which pico", () => {
    const home = JSON.stringify({ serverDir: "/Users/x/.pico/server" });
    const pairing = JSON.stringify({ serverId: "i".repeat(43) });
    const resolved = async (homeRead: string, pairingRead: string) =>
      (await run("-", "resolve", homeRead, pairingRead)) as unknown as {
        identity: string;
        name?: string;
      };

    it("names the pico by the home file, else by the pairing, and says none only for a pairing that is absent", async () => {
      expect((await resolved(home, "absent")).identity).toBe("pico");
      expect((await resolved(home, pairing)).name).toBe((await resolved(home, "absent")).name);
      const same = (text: string) => JSON.stringify({ serverDir: text, serverId: text });
      expect((await resolved(same("s"), "absent")).name).not.toBe(
        (await resolved("absent", same("s"))).name,
      );
      expect((await resolved("absent", pairing)).identity).toBe("pico");
      expect(await resolved("absent", "absent")).toStrictEqual({ identity: "none" });
    });

    it("answers unknown, never none, for a read that failed or a file that does not decode", async () => {
      for (const [homeRead, pairingRead] of [
        ["failed", "absent"],
        ["{", "absent"],
        [JSON.stringify({ other: 1 }), "absent"],
        ["absent", "failed"],
        ["absent", "{"],
        ["absent", JSON.stringify({ other: 1 })],
      ] as const)
        expect(await resolved(homeRead, pairingRead)).toStrictEqual({ identity: "unknown" });
    });

    it("keeps every page while the pairing cannot be read, and removes them for another pico or for none", async () => {
      await fetched("one", "a");
      await opened("one");
      expect((await run("unknown", "start")).answer).toBeNull();
      expect((await run("unknown", "status")).dirs).toStrictEqual([idOf("a")]);
      expect((await run("one", "start")).answer).toBe(idOf("a"));
      expect((await run("two", "start")).dirs).toStrictEqual([]);
      await fetched("two", "b");
      await opened("two");
      expect((await run("none", "start")).dirs).toStrictEqual([]);
      expect((await run("none", "start")).answer).toBeNull();
    });

    it("shows the stored page again once the pairing reads, though the start before could not tell", async () => {
      await fetched("one", "a");
      await opened("one");
      expect((await run("unknown", "start")).answer).toBeNull();
      expect((await run("one", "show")).answer).toBe(idOf("a"));
      expect((await run("one", "detour", "1")).answer).toBeNull();
      expect((await run("one", "detour", "0")).answer).toBe(idOf("a"));
    });

    it("keeps no page for a fetch that begins while the pairing cannot be read", async () => {
      const { error } = await begin("unknown", "a");
      expect(error).toContain("which pico");
    });
  });

  describe("a page that waits", () => {
    it("goes on trial at once when the app starts again, and is not fetched again", async () => {
      await fetched("one", "a");
      await opened("one");
      expect((await fetched("one", "b")).status).toMatchObject({
        shown: idOf("a"),
        ready: idOf("b"),
      });
      const start = await run("one", "start");
      expect(start.answer).toBe(idOf("b"));
      expect(start.status).toMatchObject({ shown: idOf("b"), ready: null });
      expect(start.state?.trying).toStrictEqual({ id: idOf("b"), inFront: true });
      expect((await begin("one", "b")).answer).toStrictEqual([]);
    });

    it("is the shown page after the first fetch when the app starts before anything was shown", async () => {
      await fetched("one", "a");
      const start = await run("one", "start");
      expect(start.answer).toBe(idOf("a"));
      expect(start.status.ready).toBeNull();
    });

    it("keeps at most two whole pages at any time: the shown one and the ready one, and the one before while the shown one is on trial", async () => {
      await fetched("one", "a");
      await opened("one");
      await fetched("one", "b");
      expect((await run("one", "use", idOf("b"), "1")).dirs).toStrictEqual(
        paths(idOf("a"), idOf("b")),
      );
      // b is on trial, so a stays and c's files wait where they are.
      const waiting = await begin("one", "c");
      for (const path of waiting.answer as string[])
        await put("one", "c", path, waiting.all[path as keyof typeof waiting.all]);
      const deferred = await run("one", "finish", idOf("c"));
      expect(deferred.answer).toBe(false);
      expect(deferred.dirs).toStrictEqual(paths(idOf("a"), idOf("b")));
      expect(deferred.fetching).toStrictEqual([idOf("c")]);
      const started = await run("one", "started");
      expect(started.dirs).toStrictEqual(paths(idOf("a"), idOf("b")));
      const ready = await run("one", "finish", idOf("c"));
      expect(ready.answer).toBe(true);
      expect(ready.dirs).toStrictEqual(paths(idOf("b"), idOf("c")));
      expect(ready.status).toMatchObject({ shown: idOf("b"), ready: idOf("c") });
    });

    it("replaces the one that waits with a newer one, and holds two whole pages", async () => {
      await fetched("one", "a");
      await opened("one");
      await fetched("one", "b");
      const newer = await fetched("one", "c");
      expect(newer.status.ready).toBe(idOf("c"));
      expect(newer.dirs).toStrictEqual(paths(idOf("a"), idOf("c")));
    });

    it("keeps the page before while the shown one works, and falls back on it when a file of the shown one is damaged", async () => {
      await fetched("one", "a");
      await opened("one");
      await fetched("one", "b");
      await run("one", "use", idOf("b"), "1");
      expect((await run("one", "started")).state?.before).toBe(idOf("a"));
      await writeFile(join(root, idOf("b"), "page.js"), "page X");
      const start = await run("one", "start");
      expect(start.answer).toBe(idOf("a"));
      expect(start.dirs).toStrictEqual([idOf("a")]);
    });

    it("saves the fetch when pico goes back to the page before: it is ready again without its files asked for", async () => {
      await fetched("one", "a");
      await opened("one");
      await fetched("one", "b");
      await run("one", "use", idOf("b"), "1");
      await run("one", "started");
      expect((await begin("one", "a")).answer).toStrictEqual([]);
      const back = await run("one", "finish", idOf("a"));
      expect(back.status).toMatchObject({ shown: idOf("b"), ready: idOf("a") });
      expect(back.dirs).toStrictEqual(paths(idOf("a"), idOf("b")));
    });

    it("ends the wait of a page that is ready when pico runs with another page than that one, the shown one included", async () => {
      await fetched("one", "a");
      await opened("one");
      await fetched("one", "b");
      expect((await run("one", "offered", idOf("a"))).status.ready).toBeNull();
      expect((await run("one", "offered", idOf("a"))).dirs).toStrictEqual([idOf("a")]);
      await fetched("one", "b");
      expect((await run("one", "offered", idOf("b"))).status.ready).toBe(idOf("b"));
      expect((await run("one", "offered", idOf("c"))).status.ready).toBeNull();
      expect((await run("one", "start")).answer).toBe(idOf("a"));
    });

    it("names the page ready before its files move in, so that a kill between the two ends with the page on trial and not fetched again", async () => {
      await fetched("one", "a");
      await opened("one");
      await fetched("one", "b");
      await rename(join(root, idOf("b")), join(root, ".fetch", idOf("b"))).catch(async () => {
        await mkdir(join(root, ".fetch"), { recursive: true });
        await rename(join(root, idOf("b")), join(root, ".fetch", idOf("b")));
      });
      const start = await run("one", "start");
      expect(start.answer).toBe(idOf("b"));
      expect(start.dirs).toStrictEqual(paths(idOf("a"), idOf("b")));
      expect(start.fetching).toStrictEqual([]);
    });

    it("never holds three whole pages while a page is made ready: the page before goes first", async () => {
      await fetched("one", "a");
      await opened("one");
      await fetched("one", "b");
      await run("one", "use", idOf("b"), "1");
      await run("one", "started");
      const { all, answer } = await begin("one", "c");
      for (const path of answer as string[])
        await put("one", "c", path, all[path as keyof typeof all]);
      const ready = await run("one", "finish", idOf("c"));
      expect(ready.dirs).toStrictEqual(paths(idOf("b"), idOf("c")));
      expect(ready.state?.before).toBeUndefined();
    });

    it("is used only when it is the ready page", async () => {
      await fetched("one", "a");
      await opened("one");
      expect((await run("one", "use", idOf("b"), "1")).error).toContain("not ready");
      expect((await run("one", "use", idOf("a"), "1")).error).toContain("not ready");
    });

    it("does not stay ready when its files are damaged, and is fetched again", async () => {
      await fetched("one", "a");
      await opened("one");
      await fetched("one", "b");
      await writeFile(join(root, idOf("b"), "page.js"), "page X");
      const start = await run("one", "start");
      expect(start.answer).toBe(idOf("a"));
      expect(start.status.ready).toBeNull();
      expect((await begin("one", "b")).answer).toStrictEqual(["index.html", "page.js"]);
    });
  });

  describe("a fetch that is cut", () => {
    it("is resumed by the app that starts again: the files it holds are not asked for again", async () => {
      const first = await begin("one", "a");
      expect(first.answer).toStrictEqual(["index.html", "shared.js", "page.js"]);
      await put("one", "a", "index.html", first.all["index.html"]);
      await put("one", "a", "shared.js", first.all["shared.js"]);
      const second = await begin("one", "a");
      expect(second.answer).toStrictEqual(["page.js"]);
      expect((await run("one", "finish", idOf("a"))).error).toContain("missing files");
      await put("one", "a", "page.js", second.all["page.js"]);
      expect((await run("one", "finish", idOf("a"))).answer).toBe(true);
    });

    it("asks once for two files of a page that have the same bytes, and has both after one arrives", async () => {
      const twins = { "x.js": "same", "y.js": "same" };
      const first = await begin("one", "a", twins);
      expect(first.answer).toStrictEqual(["index.html", "shared.js", "page.js", "x.js", "y.js"]);
      await put("one", "a", "x.js", "same");
      expect((await begin("one", "a", twins)).answer).toStrictEqual([
        "index.html",
        "shared.js",
        "page.js",
      ]);
    });

    it("takes the files a kept page has for another page, by their bytes", async () => {
      await fetched("one", "a");
      await opened("one");
      expect((await begin("one", "b")).answer).toStrictEqual(["index.html", "page.js"]);
    });

    it("leaves a file that was kept only in part out of the page: a file of other bytes is asked for again", async () => {
      const first = await begin("one", "a");
      await put("one", "a", "page.js", first.all["page.js"]);
      await writeFile(join(root, ".fetch", idOf("a"), "page.js"), "cut");
      expect((await begin("one", "a")).answer).toContain("page.js");
    });

    it("starts as a new phone when state.json is not readable, and holds no page that nothing names", async () => {
      await fetched("one", "a");
      await opened("one");
      await writeFile(join(root, "state.json"), "{");
      const start = await run("one", "start");
      expect(start.answer).toBeNull();
      expect(start.dirs).toStrictEqual([]);
    });
  });

  describe("a file that does not match", () => {
    it("is refused with its name and without the checksums, and nothing of the page is kept", async () => {
      await begin("one", "a");
      expect((await put("one", "a", "page.js", "short")).error).toBe(
        "page.js did not arrive whole",
      );
      expect((await put("one", "a", "page.js", "page B")).error).toBe(
        "page.js did not arrive whole",
      );
      expect((await put("one", "a", "other.js", "x")).error).toContain("lists no file other.js");
      expect(
        (await run("one", "put", idOf("z"), "page.js", await written("z", "x"))).error,
      ).toContain("is not being fetched");
      expect((await run("one", "finish", idOf("a"))).error).toContain("missing files");
    });

    it("refuses a page that lists a file that climbs out of it, a duplicate, or no index.html", async () => {
      for (const files of [{ "../x.js": "x" }, { "a/b.js": "x" }, { ".manifest.json": "x" }]) {
        expect((await begin("one", "a", files)).error).toContain("files the app does not accept");
      }
      const none = {
        id: idOf("a"),
        files: [{ path: "page.js", sha256: sha("x"), size: 1 }],
      };
      expect(
        (await run("one", "begin", await written("none", JSON.stringify(none)))).error,
      ).toContain("does not accept");
      const index = { path: "index.html", sha256: sha("x"), size: 1 };
      const twice = { id: idOf("a"), files: [index, index] };
      expect(
        (await run("one", "begin", await written("twice", JSON.stringify(twice)))).error,
      ).toContain("does not accept");
      const named = { id: "../etc", files: none.files };
      expect(
        (await run("one", "begin", await written("named", JSON.stringify(named)))).error,
      ).toContain("page id");
    });
  });

  describe("a page on trial", () => {
    it("falls back to the page before when it did not start, and stays refused until pico offers another page", async () => {
      await fetched("one", "a");
      await opened("one");
      await fetched("one", "b");
      await run("one", "use", idOf("b"), "1");
      const failed = await run("one", "failed", "it did not say that it started");
      expect(failed.status).toMatchObject({
        shown: idOf("a"),
        refused: { id: idOf("b") },
        ready: null,
      });
      expect(failed.dirs).toStrictEqual([idOf("a")]);
      // Pico offers the page that runs, which is not the refused one: the refusal ends, and b may be offered again.
      expect((await run("one", "offered", idOf("b"))).status.refused).not.toBeNull();
      expect((await run("one", "offered", idOf("a"))).status.refused).toBeNull();
      expect((await fetched("one", "b")).status.ready).toBe(idOf("b"));
    });

    it("is refused at the next start when the app ended while it started in front, and not when it was not in front or not shown", async () => {
      await fetched("one", "a");
      await opened("one");
      await fetched("one", "b");
      await run("one", "use", idOf("b"), "1");
      const start = await run("one", "start");
      expect(start.answer).toBe(idOf("a"));
      expect(start.status.refused).toMatchObject({
        id: idOf("b"),
        reason: "the app ended while this page started",
      });

      await fetched("one", "c");
      await run("one", "use", idOf("c"), "0");
      expect((await run("one", "start")).answer).toBe(idOf("c"));
    });

    it("does not count while the app shows its own page for pairing, and counts again once the page is loaded again", async () => {
      await fetched("one", "a");
      await opened("one");
      await fetched("one", "b");
      await run("one", "use", idOf("b"), "1");
      expect((await run("one", "detour", "1")).state?.trying).toStrictEqual({
        id: idOf("b"),
        inFront: false,
      });
      expect((await run("one", "detour", "0")).state?.trying).toStrictEqual({
        id: idOf("b"),
        inFront: true,
      });
      await run("one", "detour", "1");
      const killed = await run("one", "start");
      expect(killed.answer).toBe(idOf("b"));
      expect(killed.status.refused).toBeNull();
    });

    it("counts only while the app is in front", async () => {
      await fetched("one", "a");
      await opened("one");
      await fetched("one", "b");
      await run("one", "use", idOf("b"), "1");
      expect((await run("one", "front", "0")).state?.trying?.inFront).toBe(false);
      expect((await run("one", "stopped", "the web view ended")).answer).toBe(false);
      expect((await run("one", "front", "1")).state?.trying?.inFront).toBe(true);
      const stopped = await run("one", "stopped", "the web view ended while it started");
      expect(stopped.answer).toBe(true);
      expect(stopped.status.shown).toBe(idOf("a"));
    });

    it("refuses the shown page when its updater died after it started, and shows the page before", async () => {
      await fetched("one", "a");
      await opened("one");
      await fetched("one", "b");
      await run("one", "use", idOf("b"), "1");
      await run("one", "started");
      const failed = await run("one", "failed", "the updater broke");
      expect(failed.status).toMatchObject({ shown: idOf("a"), refused: { id: idOf("b") } });
    });

    it("does not refuse the stored page for a failure of the app's own page over it", async () => {
      await fetched("one", "a");
      await opened("one");
      await fetched("one", "b");
      await run("one", "use", idOf("b"), "1");
      await run("one", "started");
      const own = await run("one", "failed", "the app's own page broke", "-");
      expect(own.answer).toBe(false);
      expect(own.status).toMatchObject({ shown: idOf("b"), refused: null });
      expect(own.dirs).toStrictEqual(paths(idOf("a"), idOf("b")));
      const other = await run("one", "failed", "another page broke", idOf("a"));
      expect(other.answer).toBe(false);
      expect(other.status.shown).toBe(idOf("b"));
    });

    it("gives the link that opened the app only to the app's own page", async () => {
      await fetched("one", "a");
      await opened("one");
      const asked = (await run("one", "link", "usepico://pair?offer=secret", idOf("a"), "-", "-"))
        .answer;
      expect(asked).toStrictEqual([null, "usepico://pair?offer=secret", null]);
    });

    it("keeps the first page that works when it is the only one, and shows the app's own page when it fails", async () => {
      await fetched("one", "a");
      expect((await run("one", "start")).answer).toBe(idOf("a"));
      const failed = await run("one", "failed", "it threw");
      expect(failed.status).toMatchObject({ shown: null, refused: { id: idOf("a") } });
      expect(failed.dirs).toStrictEqual([]);
    });
  });
});
