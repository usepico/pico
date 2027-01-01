// @effect-diagnostics nodeBuiltinImport:off -- a plain test that drives a Bun script over real files
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { publish } from "../test/page-cache-child.ts";

// A release that holds only the page build's child: the wrapper in the place of the real one, and a stand-in
// child-real.ts that counts its runs in <root>/runs and writes a page made by a real Bun.build of what the plugins'
// ui.ts hold. FAKE picks what it answers, TOUCH names a file it rewrites during the build, RELINK a link it
// switches, and BUILD how it calls Bun.build.
const realChild = `
import { appendFileSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
const request = JSON.parse(Bun.argv[2]);
appendFileSync(process.env.RUNS, "run\\n");
const fake = process.env.FAKE ?? "built";
mkdirSync(request.out + "/page", { recursive: true });
const entry = request.out + "/entry.js";
const texts = [];
if (process.env.BUILD !== "none") {
  for (const [at, each] of request.plugins.filter((plugin) => plugin.from === "user").entries()) {
    const built = await Bun.build({
      entrypoints: [entry],
      files: { [entry]: "import * as all from " + JSON.stringify(each.ui) + "; globalThis.page = all;" },
      root: request.out,
      metafile: process.env.BUILD !== "no-metafile" || at > 0,
      throw: false,
      target: "browser",
      loader: { ".toml": "text" },
    });
    texts.push(await built.outputs[0].text());
  }
}
writeFileSync(request.out + "/page/page.json", JSON.stringify({ texts, runs: readFileSync(process.env.RUNS, "utf8").split("\\n").length - 1 }));
if (process.env.TOUCH) writeFileSync(process.env.TOUCH, readFileSync(process.env.TOUCH, "utf8"));
if (process.env.RELINK) {
  const [link, during, after] = process.env.RELINK.split(",");
  for (const target of [during, after]) {
    rmSync(link);
    symlinkSync(target, link);
  }
}
if (fake === "hang") await new Promise(() => {});
writeFileSync(
  request.out + "/result.json",
  JSON.stringify(
    fake === "not-built"
      ? { _tag: "NotBuilt", problem: "no" }
      : { _tag: "Built", id: "page", failed: fake === "partly" ? [{ package: "@me/a", reason: "no" }] : [] },
  ),
);
`;

let root = "";
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "page-cache-"));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const releaseIn = (at: string, version = "1") => {
  const src = `${at}/packages/page-build/src`;
  mkdirSync(src, { recursive: true });
  cpSync(`${import.meta.dirname}/../test/page-cache-child.ts`, `${src}/child.ts`);
  writeFileSync(`${src}/child-real.ts`, realChild);
  mkdirSync(`${at}/plugins/ui/desktop/src`, { recursive: true });
  writeFileSync(`${at}/plugins/ui/desktop/src/ui.ts`, "export default 1;\n");
  writeFileSync(`${at}/release.json`, JSON.stringify({ version }));
  return version;
};

const homeWith = (name: string, files: Readonly<Record<string, string>> = { "ui.ts": "one" }) => {
  const dir = `${root}/${name}/user/plugins/a`;
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(dir, path, ".."), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
  return { home: `${root}/${name}`, dir };
};

const sleep = () => Bun.sleep(20);

interface Start {
  readonly release?: string;
  readonly version?: string;
  readonly home: { readonly home: string; readonly dir: string };
  readonly plugins?: ReadonlyArray<string>;
  readonly env?: Record<string, string>;
  readonly store?: string | null;
  readonly id?: number;
}

let starts = 0;

// One start's page build, as the daemon asks for it. Answers what the build left in its out.
const launch = ({
  release = `${root}/release`,
  version = "1",
  home,
  plugins,
  env,
  store = `${root}/store`,
}: Start) => {
  starts += 1;
  const out = `${home.home}/page/.next-${starts}`;
  mkdirSync(out, { recursive: true, mode: 0o700 });
  const request = {
    release,
    version,
    out,
    plugins: (plugins ?? ["@me/a"]).map((name) =>
      name === "@pico/own"
        ? {
            package: name,
            from: "pico",
            dir: `${release}/plugins/ui/desktop`,
            ui: `${release}/plugins/ui/desktop/src/ui.ts`,
          }
        : { package: name, from: "user", dir: home.dir, ui: `${home.dir}/ui.ts` },
    ),
  };
  const child = Bun.spawn(
    [process.execPath, `${release}/packages/page-build/src/child.ts`, JSON.stringify(request)],
    {
      cwd: out,
      env: {
        ...process.env,
        PICO_TEST_PAGE_CACHE: undefined,
        ...(store === null ? {} : { PICO_TEST_PAGE_CACHE: store }),
        RUNS: `${root}/runs`,
        ...env,
      },
      stdio: ["ignore", "ignore", "ignore"],
    },
  );
  return { out, child, exited: child.exited };
};

const start = async (options: Start) => {
  const { out, exited } = launch(options);
  return { out, code: await exited };
};

const runs = () =>
  existsSync(`${root}/runs`) ? readFileSync(`${root}/runs`, "utf8").split("\n").length - 1 : 0;
const pageOf = (out: string) => readFileSync(`${out}/page/page.json`, "utf8");
const log = () =>
  readFileSync(`${root}/store/starts.log`, "utf8")
    .split("\n")
    .filter((line) => line !== "")
    .map((line) => JSON.parse(line).page);

describe("the page build in a test release", () => {
  beforeEach(() => {
    starts = 0;
    releaseIn(`${root}/release`);
  });

  it("copies the page and answer of the same content to another home, and notes that it did", async () => {
    const first = await start({ home: homeWith("h1") });
    const second = await start({ home: homeWith("h2") });
    expect([first.code, second.code, runs()]).toEqual([0, 0, 1]);
    expect(pageOf(second.out)).toBe(pageOf(first.out));
    expect(readFileSync(`${second.out}/result.json`, "utf8")).toBe(
      readFileSync(`${first.out}/result.json`, "utf8"),
    );
    expect(log()).toEqual(["built", "reused"]);
  });

  it("gives the files the modes a real build does", async () => {
    await start({ home: homeWith("h1") });
    const second = await start({ home: homeWith("h2") });
    const mode = (path: string) => statSync(path).mode & 0o777;
    expect([
      mode(`${second.out}/result.json`),
      mode(`${second.out}/page/page.json`),
      mode(`${second.out}/page`),
    ]).toEqual([0o600, 0o600, 0o700]);
  });

  it("builds again when a file of the plugin changed, also one in its node_modules", async () => {
    const files = { "ui.ts": "one", "node_modules/dep/index.js": "dep one" };
    await start({ home: homeWith("h1", files) });
    const edited = await start({ home: homeWith("h2", { ...files, "ui.ts": "two" }) });
    const dep = await start({
      home: homeWith("h3", { ...files, "node_modules/dep/index.js": "dep two" }),
    });
    expect(runs()).toBe(3);
    expect(pageOf(edited.out)).toContain("two");
    expect(dep.code).toBe(0);
  });

  it("builds again when a file of the plugin is a symlink whose target changed, and ends on a link to a parent", async () => {
    const link = (name: string, text: string) => {
      const home = homeWith(name, { "ui.ts": "one" });
      writeFileSync(`${root}/${name}-shared.txt`, text);
      symlinkSync(`${root}/${name}-shared.txt`, `${home.dir}/shared.txt`);
      symlinkSync("..", `${home.dir}/up`);
      symlinkSync("..", `${home.dir}/up-too`);
      return home;
    };
    await start({ home: link("h1", "a") });
    await start({ home: link("h2", "a") });
    await start({ home: link("h3", "b") });
    expect(runs()).toBe(2);
  });

  it("builds again when a symlink of the plugin leads to another file of the same text", async () => {
    const pages = [];
    for (const [name, folder] of [
      ["one", "a"],
      ["two", "b"],
    ] as const) {
      const home = homeWith(name, {
        "ui.ts": 'import link from "./link.ts";\nexport default link;\n',
        "a/module.ts": 'import dep from "./dep.ts";\nexport default dep;\n',
        "b/module.ts": 'import dep from "./dep.ts";\nexport default dep;\n',
        "a/dep.ts": 'export default "alpha";\n',
        "b/dep.ts": 'export default "beta";\n',
      });
      symlinkSync(`${folder}/module.ts`, `${home.dir}/link.ts`);
      pages.push(pageOf((await start({ home })).out));
    }
    expect([runs(), pages[0]?.includes("alpha"), pages[1]?.includes("beta")]).toEqual([
      2,
      true,
      true,
    ]);
  });

  it("builds a page made of a file outside its plugin at every start, and shows the text of that file", async () => {
    const outsides = [
      ["user/pico.toml", "../../pico.toml", "text"],
      ["user/plugins/b/ui.ts", "../b/ui.ts", "code"],
      ["user/node_modules/dep/index.js", "dep", "code"],
      ["node_modules/dep/index.js", "dep", "code"],
    ] as const;
    let expected = 0;
    for (const [path, specifier, kind] of outsides) {
      const pages = [];
      for (const [name, text] of [
        ["one", "alpha"],
        ["two", "beta"],
      ] as const) {
        const home = homeWith(`${path.replaceAll("/", "-")}-${name}`, {
          "ui.ts":
            kind === "text"
              ? `import text from ${JSON.stringify(specifier)} with { type: "text" };\nexport default text;\n`
              : `import dep from ${JSON.stringify(specifier)};\nexport default dep;\n`,
        });
        mkdirSync(join(home.home, path, ".."), { recursive: true });
        writeFileSync(
          join(home.home, path),
          kind === "text" ? text : `export default "${text}";\n`,
        );
        pages.push(pageOf((await start({ home })).out));
      }
      expected += 2;
      expect([runs(), pages[0]?.includes("alpha"), pages[1]?.includes("beta")]).toEqual([
        expected,
        true,
        true,
      ]);
    }
  });

  it("stores nothing when a build gave no list of the files it read, or no build ran", async () => {
    await start({
      home: homeWith("h1"),
      plugins: ["@me/a", "@me/a"],
      env: { BUILD: "no-metafile" },
    });
    await start({ home: homeWith("h2"), plugins: ["@me/a", "@me/a"], env: { BUILD: "none" } });
    await start({ home: homeWith("h3"), plugins: ["@me/a", "@me/a"] });
    expect(runs()).toBe(3);
  });

  it("goes past a file of the plugin that is not a regular file, without reading it", async () => {
    const fifo = (name: string) => {
      const home = homeWith(name);
      execFileSync("mkfifo", [`${home.dir}/pipe`]);
      return home;
    };
    const first = await start({ home: fifo("h1") });
    await start({ home: fifo("h2") });
    expect([first.code, runs()]).toEqual([0, 1]);
  });

  it("stores nothing of a build during which a symlink of the plugin led elsewhere and back", async () => {
    const linked = (name: string) => {
      const home = homeWith(name);
      writeFileSync(`${home.dir}/a.txt`, "a");
      writeFileSync(`${home.dir}/b.txt`, "b");
      symlinkSync("a.txt", `${home.dir}/link`);
      return { ...home, link: `${home.dir}/link` };
    };
    const home = linked("h1");
    await start({ home, env: { RELINK: `${home.link},b.txt,a.txt` } });
    await start({ home: linked("h2") });
    expect(runs()).toBe(2);
  });

  it("reuses a page whichever folder and home its plugin is in, and builds for another set of plugins", async () => {
    await start({ home: homeWith("h1") });
    await start({ home: homeWith("h2") });
    expect(runs()).toBe(1);
    await start({ home: homeWith("h3"), plugins: ["@me/a", "@pico/own"] });
    await start({ home: homeWith("h4"), plugins: ["@pico/own", "@me/a"] });
    await start({ home: homeWith("h5"), plugins: ["@me/b"] });
    expect(runs()).toBe(4);
  });

  it("builds again for another version", async () => {
    await start({ home: homeWith("h1") });
    await start({ home: homeWith("h2"), version: "2" });
    expect(runs()).toBe(2);
  });

  it("builds again when a file of the release was rewritten, also with the same text, or the release was copied", async () => {
    await start({ home: homeWith("h1") });
    await sleep();
    const file = `${root}/release/plugins/ui/desktop/src/ui.ts`;
    writeFileSync(file, readFileSync(file, "utf8"));
    await start({ home: homeWith("h2") });
    expect(runs()).toBe(2);
    await start({ home: homeWith("h3") });
    expect(runs()).toBe(2);
    cpSync(`${root}/release`, `${root}/copy`, { recursive: true });
    await start({ home: homeWith("h4"), release: `${root}/copy` });
    expect(runs()).toBe(3);
  });

  it("stores nothing of a build that left a plugin out or did not build", async () => {
    await start({ home: homeWith("h1"), env: { FAKE: "partly" } });
    await start({ home: homeWith("h2"), env: { FAKE: "not-built" } });
    await start({ home: homeWith("h3") });
    expect(runs()).toBe(3);
    await start({ home: homeWith("h4") });
    expect(runs()).toBe(3);
  });

  it("stores nothing of a build during which a file of the plugin was written", async () => {
    const home = homeWith("h1");
    await start({ home, env: { TOUCH: `${home.dir}/ui.ts` } });
    await start({ home: homeWith("h2") });
    expect(runs()).toBe(2);
  });

  it("stores nothing of a build during which a file of the release was written", async () => {
    const touching = await start({
      home: homeWith("h1"),
      env: { TOUCH: `${root}/release/release.json` },
    });
    await start({ home: homeWith("h2") });
    expect([touching.code, runs()]).toEqual([0, 2]);
    await start({ home: homeWith("h3") });
    expect(runs()).toBe(2);
  });

  it("builds a whole page for the start after one killed during its build", async () => {
    const hung = launch({ home: homeWith("h1"), env: { FAKE: "hang" } });
    while (runs() === 0) await sleep();
    hung.child.kill("SIGKILL");
    await hung.exited;
    const next = await start({ home: homeWith("h2") });
    expect([next.code, runs(), existsSync(`${next.out}/result.json`)]).toEqual([0, 2, true]);
    await start({ home: homeWith("h3") });
    expect(runs()).toBe(2);
  });

  it("builds every time without a store", async () => {
    await start({ home: homeWith("h1"), store: null });
    const second = await start({ home: homeWith("h2"), store: null });
    expect([runs(), existsSync(`${root}/store`)]).toEqual([2, false]);
    expect(pageOf(second.out)).toContain('"runs":2');
  });

  it("publishes one entry when two starts finish the same key, and leaves no half made one", () => {
    const out = `${root}/out`;
    mkdirSync(`${out}/page`, { recursive: true });
    writeFileSync(`${out}/page/page.json`, "{}");
    writeFileSync(`${out}/result.json`, "{}");
    publish(`${root}/store`, "key", out);
    publish(`${root}/store`, "key", out);
    expect(readdirSync(`${root}/store`)).toEqual(["key"]);
    expect(readdirSync(`${root}/store/key`).toSorted()).toEqual(["page", "result.json"]);
  });
});
