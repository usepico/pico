import { describe, expect, it } from "@effect/vitest";
import * as BunServices from "@effect/platform-bun/BunServices";
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";
import { dependencyFolders } from "@usepico/host";
import { tempHome, writeFile, writeToml } from "../../test/host.ts";
import { link } from "../../test/user-plugins.ts";

const folderOf = (home: string, folder: string, manifest: string) =>
  writeFile(`${home}/user/plugins/${folder}/package.json`, manifest);

const found = (home: string) =>
  Effect.map(Effect.provide(dependencyFolders(home), BunServices.layer), (rows) =>
    rows.map(({ folder, lists }) => [folder, lists] as const),
  );

describe("the folders of user/plugins/ that may list packages", () => {
  it.effect(
    "tells which package.json lists a package in a field bun installs from, whatever pico.toml says of its plugin",
    () =>
      Effect.gen(function* () {
        const home = yield* tempHome;
        yield* folderOf(home, "deps", '{ "name": "@me/deps", "dependencies": { "ago": "1.0.0" } }');
        yield* folderOf(home, "dev", '{ "devDependencies": { "ago": "1.0.0" } }');
        yield* folderOf(home, "optional", '{ "optionalDependencies": { "ago": "1.0.0" } }');
        yield* folderOf(home, "peer", '{ "peerDependencies": { "ago": "1.0.0" } }');
        yield* folderOf(home, "empty", '{ "name": "@me/empty", "dependencies": {} }');
        yield* folderOf(home, "none", '{ "name": "@me/none" }');
        yield* writeToml(home, '[plugins."@me/deps"]\nenabled = false\n');
        expect(yield* found(home)).toEqual([
          ["user/plugins/deps", Result.succeed(true)],
          ["user/plugins/dev", Result.succeed(true)],
          ["user/plugins/empty", Result.succeed(false)],
          ["user/plugins/none", Result.succeed(false)],
          ["user/plugins/optional", Result.succeed(true)],
          ["user/plugins/peer", Result.succeed(true)],
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "names a folder whose package.json cannot be read, and leaves out files, folders without one, node_modules and dot folders",
    () =>
      Effect.gen(function* () {
        const home = yield* tempHome;
        yield* folderOf(home, "torn", '{ "dependencies": ');
        yield* folderOf(home, "good", '{ "dependencies": { "ago": "1.0.0" } }');
        yield* folderOf(home, "node_modules", '{ "dependencies": { "ago": "1.0.0" } }');
        yield* folderOf(home, ".hidden", '{ "dependencies": { "ago": "1.0.0" } }');
        yield* writeFile(`${home}/user/plugins/notes.txt`, "");
        yield* writeFile(`${home}/user/plugins/bare/index.ts`, "");
        yield* link(`${home}/gone`, `${home}/user/plugins/dangling`);
        const rows = yield* found(home);
        expect(rows.map(([folder]) => folder)).toEqual([
          "user/plugins/dangling",
          "user/plugins/good",
          "user/plugins/torn",
        ]);
        expect(rows[0]?.[1]).toEqual(Result.fail("it is a link to a folder that does not exist"));
        expect(rows[1]?.[1]).toEqual(Result.succeed(true));
        expect(rows[2]?.[1]).toMatchObject({
          _tag: "Failure",
          failure: expect.stringMatching(/^package\.json: .*JSON/u),
        });
      }).pipe(Effect.scoped),
  );

  it.effect("finds nothing in a home with no user/plugins/", () =>
    Effect.gen(function* () {
      expect(yield* found(yield* tempHome)).toEqual([]);
    }).pipe(Effect.scoped),
  );
});
