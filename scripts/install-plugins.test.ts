import {
  chmodSync,
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { buildPlugin } from "./build-plugin.ts";
import { installPlugins } from "./install-plugins.ts";

const repo = join(import.meta.dirname, "..");

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

const temp = () => {
  const root = mkdtempSync(join(tmpdir(), "install-plugins-"));
  roots.push(root);
  return root;
};

const write = (file: string, content: string) => {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content);
};

// A checkout whose plugins/ holds one package for each name, each bundling this repo's effect and
// @usepico/kernel-api and exporting the text it is given.
const checkout = (plugins: Record<string, string>) => {
  const root = temp();
  mkdirSync(join(root, "node_modules", "@usepico"), { recursive: true });
  symlinkSync(join(repo, "node_modules", "effect"), join(root, "node_modules", "effect"));
  symlinkSync(
    join(repo, "packages", "kernel-api"),
    join(root, "node_modules", "@usepico", "kernel-api"),
  );
  for (const [name, text] of Object.entries(plugins)) edited(root, name, text);
  return root;
};

const edited = (root: string, name: string, text: string) => {
  const dir = join(root, "plugins", name.split("/")[1] ?? name);
  write(join(dir, "package.json"), JSON.stringify({ name, exports: { ".": "./src/index.ts" } }));
  write(join(dir, "src", "index.ts"), `export default ${JSON.stringify(text)};\n`);
};

const pluginsJson = (home: string): Record<string, string> =>
  JSON.parse(readFileSync(join(home, "state", "plugins.json"), "utf8"));

const versions = (home: string, name: string) =>
  readdirSync(join(home, "plugins", name)).toSorted();

describe("installPlugins", () => {
  it("builds each package under the checkout's plugins/ into <home>/plugins/<package>/<version>/ and points state/plugins.json at each, keeping the entries of packages it did not build", async () => {
    const root = checkout({ "@acme/plugin-a": "a", "@acme/plugin-b": "b" });
    const home = temp();
    write(join(home, "state", "plugins.json"), '{"@acme/plugin-mine": "0123456789ab"}\n');
    const changed = await installPlugins(home, root);
    const json = pluginsJson(home);
    expect(json).toStrictEqual({
      "@acme/plugin-mine": "0123456789ab",
      "@acme/plugin-a": expect.stringMatching(/^[0-9a-f]{12}$/u),
      "@acme/plugin-b": expect.stringMatching(/^[0-9a-f]{12}$/u),
    });
    expect(changed).toEqual([
      { name: "@acme/plugin-a", version: json["@acme/plugin-a"] },
      { name: "@acme/plugin-b", version: json["@acme/plugin-b"] },
    ]);
    for (const name of ["@acme/plugin-a", "@acme/plugin-b"]) {
      expect(versions(home, name)).toEqual([json[name]]);
      expect(existsSync(join(home, "plugins", name, `${json[name]}`, "dist", "index.js"))).toBe(
        true,
      );
    }
    expect(readdirSync(join(home, "state")).toSorted()).toEqual([
      "plugins-previous.json",
      "plugins.json",
      "plugins.lock",
    ]);
  }, 60_000);

  it("run again with nothing changed, changes nothing; after one package changes, gives only that one a new version, changes its entry alone, and keeps its new and previous versions only", async () => {
    const root = checkout({ "@acme/plugin-a": "a1", "@acme/plugin-b": "b" });
    const home = temp();
    await installPlugins(home, root);
    const first = pluginsJson(home);
    const text = readFileSync(join(home, "state", "plugins.json"), "utf8");
    expect(await installPlugins(home, root)).toEqual([]);
    expect(readFileSync(join(home, "state", "plugins.json"), "utf8")).toBe(text);

    edited(root, "@acme/plugin-a", "a2");
    expect((await installPlugins(home, root)).map(({ name }) => name)).toEqual(["@acme/plugin-a"]);
    const second = pluginsJson(home);
    expect(second["@acme/plugin-b"]).toBe(first["@acme/plugin-b"]);
    expect(second["@acme/plugin-a"]).not.toBe(first["@acme/plugin-a"]);
    expect(new Set(versions(home, "@acme/plugin-a"))).toEqual(
      new Set([first["@acme/plugin-a"], second["@acme/plugin-a"]]),
    );

    edited(root, "@acme/plugin-a", "a3");
    await installPlugins(home, root);
    const third = pluginsJson(home);
    expect(new Set(versions(home, "@acme/plugin-a"))).toEqual(
      new Set([second["@acme/plugin-a"], third["@acme/plugin-a"]]),
    );
    expect(versions(home, "@acme/plugin-b")).toEqual([first["@acme/plugin-b"]]);
  }, 60_000);

  it("keeps the version state/plugins-loaded.json names as well, and removes what an interrupted build left", async () => {
    const root = checkout({ "@acme/plugin-a": "a1" });
    const home = temp();
    await installPlugins(home, root);
    const first = pluginsJson(home);
    write(
      join(home, "state", "plugins-loaded.json"),
      readFileSync(join(home, "state", "plugins.json"), "utf8"),
    );
    edited(root, "@acme/plugin-a", "a2");
    await installPlugins(home, root);
    const second = pluginsJson(home);
    write(join(home, "plugins", "@acme/plugin-a", ".build-interrupted", "dist", "index.js"), "");
    edited(root, "@acme/plugin-a", "a3");
    await installPlugins(home, root);
    const third = pluginsJson(home);
    expect(new Set(versions(home, "@acme/plugin-a"))).toEqual(
      new Set([first["@acme/plugin-a"], second["@acme/plugin-a"], third["@acme/plugin-a"]]),
    );

    write(join(home, "plugins", "@acme/plugin-a", ".build-interrupted", "dist", "index.js"), "");
    expect(await installPlugins(home, root)).toEqual([]);
    expect(new Set(versions(home, "@acme/plugin-a"))).toEqual(
      new Set([first["@acme/plugin-a"], second["@acme/plugin-a"], third["@acme/plugin-a"]]),
    );
  }, 60_000);

  it("removes the versions it no longer keeps when nothing changed, as after an install stopped once it wrote plugins.json", async () => {
    const root = checkout({ "@acme/plugin-a": "a1" });
    const home = temp();
    await installPlugins(home, root);
    const first = pluginsJson(home)["@acme/plugin-a"];
    edited(root, "@acme/plugin-a", "a2");
    await installPlugins(home, root);
    const second = pluginsJson(home)["@acme/plugin-a"];
    edited(root, "@acme/plugin-a", "a3");
    await installPlugins(home, root);
    const third = pluginsJson(home)["@acme/plugin-a"];
    edited(root, "@acme/plugin-a", "a1");
    await buildPlugin(join(root, "plugins", "plugin-a"), join(home, "plugins", "@acme/plugin-a"));
    edited(root, "@acme/plugin-a", "a3");
    expect(new Set(versions(home, "@acme/plugin-a"))).toEqual(new Set([first, second, third]));

    expect(await installPlugins(home, root)).toEqual([]);
    expect(new Set(versions(home, "@acme/plugin-a"))).toEqual(new Set([second, third]));
  }, 60_000);

  it("keeps the version that was previous before an install that failed to write plugins.json, when the next install changes nothing, and lets it go after the next change", async () => {
    const root = checkout({ "@acme/plugin-a": "a1" });
    const home = temp();
    await installPlugins(home, root);
    const first = pluginsJson(home)["@acme/plugin-a"];
    edited(root, "@acme/plugin-a", "a2");
    await installPlugins(home, root);
    const second = pluginsJson(home)["@acme/plugin-a"];
    edited(root, "@acme/plugin-a", "a3");
    const blocked = join(home, "state", `plugins.json.${process.pid}`);
    mkdirSync(blocked);
    await expect(installPlugins(home, root)).rejects.toThrow("EISDIR");
    rmSync(blocked, { recursive: true });
    expect(pluginsJson(home)["@acme/plugin-a"]).toBe(second);

    edited(root, "@acme/plugin-a", "a2");
    expect(await installPlugins(home, root)).toEqual([]);
    expect(new Set(versions(home, "@acme/plugin-a"))).toEqual(new Set([first, second]));

    edited(root, "@acme/plugin-a", "a4");
    await installPlugins(home, root);
    const fourth = pluginsJson(home)["@acme/plugin-a"];
    expect(new Set(versions(home, "@acme/plugin-a"))).toEqual(new Set([second, fourth]));
  }, 60_000);

  it("hard-links a file a version holds beside its bundle to an identical one another installed version holds, and leaves a different one of the same size its own", async () => {
    const root = checkout({});
    write(join(root, "addon.node"), "the addon\n");
    write(join(root, "other.node"), "other one\n");
    const withFile = (name: string, from: string) => {
      edited(root, name, name);
      const dir = join(root, "plugins", name.split("/")[1] ?? name);
      write(
        join(dir, "package.json"),
        JSON.stringify({ name, exports: { ".": "./src/index.ts" }, pico: { files: "./files.ts" } }),
      );
      write(
        join(dir, "files.ts"),
        `export const files = () => ({ "native/addon.node": ${JSON.stringify(join(root, from))} });\n`,
      );
    };
    withFile("@acme/plugin-a", "addon.node");
    withFile("@acme/plugin-b", "addon.node");
    withFile("@acme/plugin-c", "other.node");
    const home = temp();
    await installPlugins(home, root);
    const json = pluginsJson(home);
    const addonOf = (name: string) =>
      join(home, "plugins", name, `${json[name]}`, "native", "addon.node");
    expect(statSync(addonOf("@acme/plugin-b")).ino).toBe(statSync(addonOf("@acme/plugin-a")).ino);
    expect(statSync(addonOf("@acme/plugin-c")).ino).not.toBe(
      statSync(addonOf("@acme/plugin-a")).ino,
    );
    expect(readFileSync(addonOf("@acme/plugin-c"), "utf8")).toBe("other one\n");
    expect(readFileSync(addonOf("@acme/plugin-b"), "utf8")).toBe("the addon\n");
  }, 60_000);

  it("leaves two identical files of different modes unlinked, each with its own mode", async () => {
    const root = checkout({});
    write(join(root, "helper"), "the helper\n");
    write(join(root, "data"), "the helper\n");
    chmodSync(join(root, "helper"), 0o755);
    chmodSync(join(root, "data"), 0o644);
    for (const [name, from] of [
      ["@acme/plugin-a", "helper"],
      ["@acme/plugin-b", "data"],
    ] as const) {
      edited(root, name, name);
      const dir = join(root, "plugins", name.split("/")[1] ?? name);
      write(
        join(dir, "package.json"),
        JSON.stringify({ name, exports: { ".": "./src/index.ts" }, pico: { files: "./files.ts" } }),
      );
      write(
        join(dir, "files.ts"),
        `export const files = () => ({ "bin/helper": ${JSON.stringify(join(root, from))} });\n`,
      );
    }
    const home = temp();
    await installPlugins(home, root);
    const json = pluginsJson(home);
    const helperOf = (name: string) =>
      statSync(join(home, "plugins", name, `${json[name]}`, "bin", "helper"));
    expect(helperOf("@acme/plugin-a").mode & 0o777).toBe(0o755);
    expect(helperOf("@acme/plugin-b").mode & 0o777).toBe(0o644);
    expect(helperOf("@acme/plugin-b").ino).not.toBe(helperOf("@acme/plugin-a").ino);
  }, 60_000);

  it("removes the temporary link an install stopped while it linked left, and links again, and keeps a plugin's own file whatever its name", async () => {
    const root = checkout({});
    write(join(root, "addon.node"), "the addon\n");
    write(join(root, "helper"), "a helper\n");
    for (const name of ["@acme/plugin-a", "@acme/plugin-b"]) {
      edited(root, name, name);
      const dir = join(root, "plugins", name.split("/")[1] ?? name);
      write(
        join(dir, "package.json"),
        JSON.stringify({ name, exports: { ".": "./src/index.ts" }, pico: { files: "./files.ts" } }),
      );
      write(
        join(dir, "files.ts"),
        `export const files = () => ({ "native/addon.node": ${JSON.stringify(join(root, "addon.node"))}, "native/helper.pico-link": ${JSON.stringify(join(root, "helper"))} });\n`,
      );
    }
    const home = temp();
    await installPlugins(home, root);
    const json = pluginsJson(home);
    const addonOf = (name: string) =>
      join(home, "plugins", name, `${json[name]}`, "native", "addon.node");
    for (const name of ["@acme/plugin-a", "@acme/plugin-b"]) {
      rmSync(addonOf(name));
      write(addonOf(name), "the addon\n");
    }
    linkSync(addonOf("@acme/plugin-a"), join(home, "state", "plugins.link"));
    await installPlugins(home, root);
    expect(readdirSync(join(home, "state")).toSorted()).toEqual([
      "plugins-previous.json",
      "plugins.json",
      "plugins.lock",
    ]);
    for (const name of ["@acme/plugin-a", "@acme/plugin-b"]) {
      expect(readdirSync(dirname(addonOf(name))).toSorted()).toEqual([
        "addon.node",
        "helper.pico-link",
      ]);
      expect(readFileSync(addonOf(name), "utf8")).toBe("the addon\n");
    }
    expect(statSync(addonOf("@acme/plugin-b")).ino).toBe(statSync(addonOf("@acme/plugin-a")).ino);
  }, 60_000);

  it("links every name of a file that two names share to an identical file, so the content takes its space once", async () => {
    const root = checkout({});
    write(join(root, "addon.node"), "the addon\n");
    const names = ["@acme/plugin-a", "@acme/plugin-b", "@acme/plugin-c", "@acme/plugin-d"];
    for (const name of names) {
      edited(root, name, name);
      const dir = join(root, "plugins", name.split("/")[1] ?? name);
      write(
        join(dir, "package.json"),
        JSON.stringify({ name, exports: { ".": "./src/index.ts" }, pico: { files: "./files.ts" } }),
      );
      write(
        join(dir, "files.ts"),
        `export const files = () => ({ "native/addon.node": ${JSON.stringify(join(root, "addon.node"))} });\n`,
      );
    }
    const home = temp();
    await installPlugins(home, root);
    const json = pluginsJson(home);
    const addonOf = (name: string) =>
      join(home, "plugins", name, `${json[name]}`, "native", "addon.node");
    rmSync(addonOf("@acme/plugin-c"));
    write(addonOf("@acme/plugin-c"), "the addon\n");
    rmSync(addonOf("@acme/plugin-d"));
    linkSync(addonOf("@acme/plugin-c"), addonOf("@acme/plugin-d"));
    await installPlugins(home, root);
    expect(new Set(names.map((name) => statSync(addonOf(name)).ino)).size).toBe(1);
  }, 60_000);

  it("when a package fails to build, fails with its error once every other build has ended, and writes no plugins.json", async () => {
    const root = checkout({ "@acme/plugin-b": "b" });
    write(
      join(root, "plugins", "plugin-a", "package.json"),
      JSON.stringify({ name: "@acme/plugin-a" }),
    );
    const home = temp();
    await expect(installPlugins(home, root)).rejects.toThrow(
      `${join(root, "plugins", "plugin-a")}/package.json exports no "." entry`,
    );
    expect(versions(home, "@acme/plugin-b")).toHaveLength(1);
    expect(existsSync(join(home, "state", "plugins.json"))).toBe(false);
  }, 60_000);

  it("run at once into one home, keeps the entries of both", async () => {
    const a = checkout({ "@acme/plugin-a": "a" });
    const b = checkout({ "@acme/plugin-b": "b" });
    const home = temp();
    await Promise.all([installPlugins(home, a), installPlugins(home, b)]);
    expect(Object.keys(pluginsJson(home)).toSorted()).toEqual(["@acme/plugin-a", "@acme/plugin-b"]);
  }, 60_000);

  it("fails naming plugins.json when it does not map each package to a version name, and writes nothing", async () => {
    const root = checkout({ "@acme/plugin-a": "a" });
    const home = temp();
    write(join(home, "state", "plugins.json"), '{"@acme/plugin-a": 1}\n');
    await expect(installPlugins(home, root)).rejects.toThrow(
      `${join(home, "state", "plugins.json")} does not map each plugin package to a version directory`,
    );
    expect(readdirSync(home)).toEqual(["state"]);
  }, 60_000);
});
