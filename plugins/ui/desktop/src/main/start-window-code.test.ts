// @effect-diagnostics globalTimers:off
import { createHash } from "node:crypto";
import { describe, expect, it } from "@effect/vitest";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { start } from "@usepico/ui-desktop/main";
import { appDir, fakeElectron, blankLayer } from "../../test/fake-electron.ts";

describe("the desktop app's main process with window code in the page", () => {
  const sha = (text: string) => createHash("sha256").update(text).digest("hex");

  // Writes the page with the id and the given window code into the home.
  // listed is what its page.json says the files hash to, when that is not what they are.
  const writePage = (
    home: string,
    id: string,
    main: string,
    preload: string,
    listed = { main, preload },
  ) => {
    const desktop = join(home, "page", id, "desktop");
    mkdirSync(desktop, { recursive: true });
    writeFileSync(join(desktop, "index.html"), "<p>the page</p>");
    writeFileSync(join(desktop, "main.js"), main);
    writeFileSync(join(desktop, "preload.cjs"), preload);
    writeFileSync(join(desktop, "layer-preload.cjs"), "// the layer preload script");
    const file = (path: string, text: string) => ({
      path,
      sha256: sha(text),
      size: text.length,
      type: "text/plain",
    });
    writeFileSync(
      join(home, "page", id, "page.json"),
      JSON.stringify({
        id,
        version: "1",
        shells: { desktop: [file("index.html", "<p>the page</p>")], phone: [] },
        code: {
          desktop: [file("main.js", listed.main), file("preload.cjs", listed.preload)],
          phone: [],
        },
      }),
    );
  };

  const makeCurrent = (home: string, id: string) =>
    writeFileSync(
      join(home, "page", "current.json"),
      JSON.stringify({ page: id, plugins: [], previous: null, pid: 1 }),
    );

  // A home whose current page has the id and the given window code.
  const homeWith = (id: string, main: string, preload: string, listed = { main, preload }) => {
    const home = mkdtempSync(join(realpathSync(tmpdir()), "start-home-"));
    writePage(home, id, main, preload, listed);
    makeCurrent(home, id);
    return home;
  };

  // Starts the app on the home, lets `meanwhile` change the home, and then has the window ask for its page.
  const opened = async (home: string, failed?: string, meanwhile?: () => void, asks = 1) => {
    const electron = fakeElectron([]);
    await start(electron.parts, {
      argv: [],
      env: { PICO_HOME: home },
      dir: appDir,
      layer: blankLayer,
      failed,
      platform: "linux",
    });
    meanwhile?.();
    for (let ask = 1; ask < asks; ask++) await electron.fetch("/index.html");
    const response = await electron.fetch("/index.html");
    return { status: response?.status, text: await response?.text(), events: electron.events };
  };

  const id = "0123456789ab";
  const own = { main: "// the window code", preload: "// the preload script" };

  it("serves the page, and starts nothing again, when its window code is the code that runs", async () => {
    const home = homeWith(id, own.main, own.preload);
    try {
      expect(await opened(home)).toStrictEqual({
        status: 200,
        text: "<p>the page</p>",
        events: ["ready"],
      });
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });

  it("starts the app again, once, when the page's window code differs, and leaves the window on its page meanwhile", async () => {
    for (const changed of [
      { main: "// another window code", preload: own.preload },
      { main: own.main, preload: "// another preload script" },
    ]) {
      const home = homeWith(id, changed.main, changed.preload);
      try {
        expect(await opened(home, undefined, undefined, 2)).toStrictEqual({
          status: 204,
          text: "",
          events: ["ready", "relaunch --pico-relaunched", "quit"],
        });
      } finally {
        rmSync(home, { recursive: true, force: true });
      }
    }
  });

  it("does not start the app again for files that are the code that runs, whatever their page.json lists", async () => {
    const home = homeWith(id, own.main, own.preload, {
      main: "// a hash that is none of the file's",
      preload: "// and another",
    });
    try {
      expect(await opened(home)).toStrictEqual({
        status: 200,
        text: "<p>the page</p>",
        events: ["ready"],
      });
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });

  const broken = "// a window code that does not load";
  const stays = { status: 200, text: "<p>the page</p>", events: ["ready"] };

  it("does not start the app again for a page whose window code did not load, nor for a newer page with the same code", async () => {
    const home = homeWith(id, broken, own.preload);
    try {
      expect(await opened(home, id)).toStrictEqual(stays);
      expect(
        await opened(home, id, () => {
          writePage(home, "ba9876543210", broken, own.preload);
          makeCurrent(home, "ba9876543210");
        }),
      ).toStrictEqual(stays);
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });

  it("starts the app again for a page that got other code after its code did not load, under the same id or another", async () => {
    const home = homeWith(id, broken, own.preload);
    try {
      const again = {
        status: 204,
        text: "",
        events: ["ready", "relaunch --pico-relaunched", "quit"],
      };
      expect(
        await opened(home, id, () => writePage(home, id, "// repaired", own.preload)),
      ).toStrictEqual(again);
      expect(
        await opened(home, id, () => {
          writePage(home, "ba9876543210", "// another", own.preload);
          makeCurrent(home, "ba9876543210");
        }),
      ).toStrictEqual(again);
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });

  it("reports a first load that ends because the app starts again as no failure, and one that ends for any other reason as one", async () => {
    const results: Array<string> = [];
    for (const code of ["// another window code", own.main]) {
      const home = homeWith(id, code, own.preload);
      try {
        const electron = fakeElectron([]);
        let end: (error: Error) => void = () => {};
        electron.load.next = () => new Promise<void>((_, reject) => (end = reject));
        const started = start(electron.parts, {
          argv: [],
          env: { PICO_HOME: home },
          dir: appDir,
          layer: blankLayer,
          platform: "linux",
        });
        // The window asks for its page once the start has read the list of hosts and opened the page's view.
        while ((await electron.fetch("/index.html")) === undefined)
          await new Promise((done) => setTimeout(done, 1));
        end(new Error("aborted"));
        results.push(
          await started.then(
            () => "ends quietly",
            (error: Error) => error.message,
          ),
        );
      } finally {
        rmSync(home, { recursive: true, force: true });
      }
    }
    expect(results).toStrictEqual(["ends quietly", "aborted"]);
  });

  it("throws before it registers anything when the preload script of the window code cannot be read, so that the loader runs its copy", () => {
    const empty = mkdtempSync(join(realpathSync(tmpdir()), "start-empty-"));
    try {
      writeFileSync(join(empty, "main.js"), "// the window code");
      const electron = fakeElectron([]);
      expect(() =>
        start(electron.parts, {
          argv: [],
          env: { PICO_HOME: "/homes/a" },
          dir: empty,
          layer: blankLayer,
          platform: "linux",
        }),
      ).toThrow();
      expect(electron.registered).toStrictEqual([]);
    } finally {
      rmSync(empty, { recursive: true, force: true });
    }
  });

  it("runs the preload script from a copy that the removal of the page does not take", async () => {
    const electron = fakeElectron([]);
    await start(electron.parts, {
      argv: [],
      env: { PICO_HOME: "/homes/a" },
      dir: appDir,
      layer: blankLayer,
      platform: "linux",
    });
    const preload = electron.partitions[0]?.preload ?? "";
    expect(preload.startsWith(appDir)).toBe(false);
    expect(readFileSync(preload, "utf8")).toBe(own.preload);
  });
});
