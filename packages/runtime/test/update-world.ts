import * as Effect from "effect/Effect";
import { built, homeWith } from "./lifecycle-process.ts";
import { writeFile } from "./runtime-process.ts";
import { platform, publish, serving, writeStage } from "./update-release.ts";

const main = `${import.meta.dirname}/../src/main.ts`;
export const version = "2027.102.1";
export const lines = (text: string) => text.split("\n").filter((line) => line !== "");

// Bytes that gzip cannot shrink, so that the bytes a download fetched show which files it fetched.
const noise = (length: number) =>
  Array.from({ length }, (_, at) => ((at * 2654435761) % 4294967296).toString(36)).join("");

export const sameFile = noise(40_000);

const runtime = (name: string) =>
  `#!/bin/sh\nshift 4\nfor arg; do [ "$arg" = version ] && echo ${name} && exit 0; done\nexec "${process.execPath}" "${main}" "$@"\n`;

const idleStatus = {
  current: null,
  previous: null,
  staged: null,
  running: null,
  launcher: null,
  exited: null,
};

export const newFiles = (extra: Readonly<Record<string, string>> = {}, at = version) => ({
  "bin/usepico": "new usepico\n",
  "bin/pico-launcher": `#!/bin/sh\necho '${JSON.stringify(idleStatus)}'\n`,
  "release/pico-runtime": runtime(at),
  "release/release.json": JSON.stringify({ version: at }),
  "release/plugins/acme/package.json": JSON.stringify({
    name: "@acme/acme",
    exports: { ".": "./index.ts" },
  }),
  "release/lib/same.js": sameFile,
  "release/lib/added.js": "added\n",
  "app/pico.app/Contents/Info.plist": "<plist new/>\n",
  ...extra,
});

export const pointer = "/update/version.json";
export const blob = `/${version}/pico-${version}-${platform}.blob`;
export const index = `/${version}/pico-${version}-${platform}.index.json.gz`;

// A home that has the old bin/ and app/ as `installed` says, and a server that publishes `version`.
export const world = (installed: Readonly<Record<string, string>> = newFiles()) =>
  Effect.gen(function* () {
    const home = yield* homeWith(built);
    const { root } = home;
    for (const [path, text] of Object.entries({ ...installed, "release/release.json": "{}" }))
      yield* writeFile(
        path.startsWith("release/")
          ? `${home.home}/versions/dev/${path.slice(8)}`
          : `${home.home}/${path}`,
        text,
      );
    writeStage(`${root}/stage`, newFiles());
    const published = publish(`${root}/dist`, version, `${root}/stage`);
    const served = yield* serving(`${root}/dist`);
    const env = { PICO_UPDATE_URL: served.url };
    const update = (...args: ReadonlyArray<string>) => home.run(["update", ...args], env);
    return { ...home, published, served, update, env, cached: `${home.home}/cache/update` };
  });
