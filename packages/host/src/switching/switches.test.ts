import * as BunServices from "@effect/platform-bun/BunServices";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Host from "@usepico/host";
import { fixture, reportOf, requirer, tempHome, writeFile, writeToml } from "../../test/host.ts";
import { manifest, named, plugin } from "../../test/user-plugins.ts";
import { C, P, plugins, switchingFor } from "../../test/switching.ts";

describe("switches", () => {
  it.effect(
    "name the plugins each one requires, null for what did not load, and the name of one of pico's own that pico.toml turned off",
    () =>
      Effect.gen(function* () {
        const home = yield* tempHome;
        const own = `${home}/release/quiet`;
        yield* writeFile(
          `${own}/package.json`,
          '{"name": "@usepico/quiet", "exports": {".": "index.ts"}}',
        );
        yield* writeFile(
          `${own}/index.ts`,
          named("pico/quiet").replace(
            'await Bun.write(new URL("./imported", import.meta.url), "");\n',
            "",
          ),
        );
        yield* writeToml(home, `[plugins."@usepico/quiet"]\nenabled = false\n`);
        const report = yield* reportOf(home, plugins, { quiet: own });
        const switching = yield* Host.switching(home, report).pipe(
          Effect.provide(BunServices.layer),
        );
        expect(yield* switching.switches).toStrictEqual([
          {
            package: "@acme/notes",
            name: "acme/notes",
            requires: [],
            enabled: true,
            enabledAtStart: true,
          },
          {
            package: "@acme/shy",
            name: "acme/shy",
            requires: [],
            enabled: false,
            enabledAtStart: false,
          },
          {
            package: "@usepico/quiet",
            name: "pico/quiet",
            requires: undefined,
            enabled: false,
            enabledAtStart: false,
          },
          { package: C, name: "test/counted", requires: [], enabled: true, enabledAtStart: true },
          { package: P, name: "test/plain", requires: [], enabled: true, enabledAtStart: true },
          {
            package: requirer.package,
            name: "test/requirer",
            requires: ["test/counted"],
            enabled: true,
            enabledAtStart: true,
          },
          { package: "solo", name: "acme/solo", requires: [], enabled: true, enabledAtStart: true },
        ]);
        expect(report.plugins.find((row) => row.package === "@usepico/quiet")?.name).toBe(
          "pico/quiet",
        );
      }).pipe(Effect.scoped),
  );

  it.effect(
    "answer one row for a package that a user's folder and pico's own plugin share, the loaded one",
    () =>
      Effect.gen(function* () {
        const home = yield* tempHome;
        const own = `${home}/release/quiet`;
        yield* writeFile(
          `${own}/package.json`,
          '{"name": "@usepico/quiet", "exports": {".": "index.ts"}}',
        );
        yield* writeFile(
          `${own}/index.ts`,
          named("pico/quiet").replace(
            'await Bun.write(new URL("./imported", import.meta.url), "");\n',
            "",
          ),
        );
        yield* plugin(home, "impostor", {
          "package.json": manifest("@usepico/quiet"),
          "index.ts": named("acme/impostor"),
        });
        const report = yield* reportOf(home, [], { quiet: own });
        expect(report.switches).toStrictEqual([
          {
            package: "@usepico/quiet",
            name: "pico/quiet",
            requires: [],
            defaultEnabled: true,
            enabledAtStart: true,
          },
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "count a plugin that is off by default as off until pico.toml enables it, and a bad enabled as off",
    () =>
      Effect.gen(function* () {
        const home = yield* tempHome;
        const switching = yield* switchingFor(home);
        const enabled = () =>
          Effect.map(switching.switches, (rows) =>
            Object.fromEntries(rows.map((row) => [row.package, row.enabled])),
          );
        expect((yield* enabled())["@acme/shy"]).toBe(false);
        yield* writeToml(
          home,
          `[plugins."@acme/shy"]\nenabled = true\n[plugins."${P}"]\nenabled = "yes"\n`,
        );
        expect(yield* enabled()).toMatchObject({ "@acme/shy": true, [P]: false });
      }).pipe(Effect.scoped),
  );

  it.effect("fail with BadConfig when pico.toml does not parse now", () =>
    Effect.gen(function* () {
      const home = yield* tempHome;
      const switching = yield* switchingFor(home);
      yield* writeToml(home, "[");
      const error = yield* Effect.flip(switching.switches);
      expect(error._tag).toBe("BadConfig");
    }).pipe(Effect.scoped),
  );

  it.effect("tell a plugin that was off at the start for a problem from a choice", () =>
    Effect.gen(function* () {
      const home = yield* tempHome;
      const report = yield* reportOf(home, [], { boom: fixture("plugin-boom") });
      expect(report.switches).toStrictEqual([
        {
          package: "@acme/plugin-boom",
          name: undefined,
          requires: undefined,
          defaultEnabled: true,
          enabledAtStart: true,
        },
      ]);
    }).pipe(Effect.scoped),
  );
});
