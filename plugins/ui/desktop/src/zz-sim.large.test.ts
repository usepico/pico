// @effect-diagnostics globalJsonInEffect:off nodeBuiltinImport:off
import { layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { makeDirectory } from "@usepico/ui-page/testing";
import { BuiltApp } from "../test/electron.ts";
import { promise } from "../test/layout-window.ts";
import { FirstParty, picoHomeWith, scriptOn, startDaemon } from "../test/pico.ts";
import { existsSync, rmSync, writeFileSync } from "node:fs";

const s1 = "01KDVDNA006WS0A7AS7VS1T4S1";
const model = { provider: "anthropic", model: "claude-fable-5" };
const usage = { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 };
const base32 = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const inputId = (n: number) =>
  `01KDVDNAZ9GMVY4WD7SY5W${[3, 2, 1, 0].map((at) => base32[(n >> (5 * at)) & 31]).join("")}`;
const turn = (n: number, word: string) =>
  [
    {
      kind: "input",
      key: inputId(n),
      data: { from: "pico/server", text: `${word} ${n} about the harbor` },
    },
    { kind: "run-start", data: {} },
    {
      kind: "model-result",
      data: {
        _tag: "Reply",
        model,
        content: [
          {
            type: "text",
            text: `Answer ${n}\n\nReader line ${n}: the harbor master logged ship ${n} at the north pier, and the tide tables say it leaves at dusk with a full load.\n\nSecond paragraph ${n}: the crew of ship ${n} unloads timber, rope and salt until the lamps come on along the quay.`,
          },
        ],
        stop: "end",
        usage,
        seen: 1,
      },
    },
    { kind: "run-end", data: { _tag: "Done" } },
  ] as never;

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.layer), {
  excludeTestServices: true,
  timeout: "120 minutes",
})("sim", (it) => {
  it.effect(
    "serves",
    () =>
      Effect.gen(function* () {
        const dir = process.env["SIM_DIR"] as string;
        const home = yield* picoHomeWith();
        yield* startDaemon(home);
        const script = yield* scriptOn(home.home);
        const project = `${home.dir}/demo`;
        yield* makeDirectory(project);
        const { id: workspace } = (yield* script("pico/workspaces/create", {
          name: "demo",
          projects: [project],
        })) as { id: string };
        yield* script("pico/transcript/create", { id: s1, cwd: project });
        yield* script("pico/transcript/write", {
          session: s1,
          entries: Array.from({ length: 60 }, (_, n) => turn(n, "Question")).flat(),
        });
        yield* script("pico/workspaces/open", { workspace, session: s1 });
        writeFileSync(`${dir}/home.txt`, home.home);
        let next = 1000;
        for (;;) {
          if (existsSync(`${dir}/stop`)) return;
          const go = `${dir}/append`;
          if (existsSync(go)) {
            rmSync(go);
            for (let i = 0; i < 10; i++) {
              yield* script("pico/transcript/write", {
                session: s1,
                entries: turn(next++, "Later"),
              });
              yield* promise(() => Bun.sleep(600));
            }
            writeFileSync(`${dir}/appended`, String(Date.now()));
          }
          yield* promise(() => Bun.sleep(100));
        }
      }).pipe(Effect.scoped),
    7_000_000,
  );
});
