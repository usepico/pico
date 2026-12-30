import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { tempDir, withKernel } from "@usepico/kernel/testing";
import { Actions } from "@usepico/kernel-api";
import { images } from "@usepico/images";
import { loop } from "@usepico/loop";
import { InputId, LoopApi } from "@usepico/loop/api";
import { runEnds, until } from "@usepico/loop/testing";
import { models } from "@usepico/models";
import { fable } from "@usepico/models/testing";
import { anthropicPiProviders, fakeAnthropic, said, systemIn } from "@usepico/pi-providers/testing";
import { skills } from "@usepico/skills";
import { tools } from "@usepico/tools";
import { transcript } from "@usepico/transcript";
import { SessionId } from "@usepico/transcript/api";
import { guide } from "./index.ts";

const session = SessionId.make("01KDVDNA006WS0A7AS7VS1T4TR");
const input = InputId.make("01KDVDNAZ9GMVY4WD7SY5WWXHK");

describe("pico/guide", () => {
  it.effect("lists write-plugin with the path of its SKILL.md in a model request", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      const fake = fakeAnthropic([[said("ok")]]);
      const piProviders = yield* anthropicPiProviders(fake, dir);
      yield* withKernel(
        [
          ["transcript", transcript],
          ["images", images],
          ["models", models],
          ...piProviders.mounts,
          ["loop", loop],
          ["tools", tools],
          ["skills", skills],
          ["guide", guide],
        ],
        Effect.gen(function* () {
          yield* Actions.call(LoopApi.actions.create, { id: session, cwd: dir, model: fable });
          yield* Actions.call(LoopApi.actions.send, { session, id: input, text: "hi" });
          yield* until(session, runEnds(1));
        }),
        { dir },
      );
      const file = import.meta.dirname.replace(/src$/u, "skills/write-plugin/SKILL.md");
      expect(systemIn(fake.bodies[0])).toEqual([
        expect.stringMatching(
          new RegExp(`^Skills: .+\\n- write-plugin: .+ \\(${RegExp.escape(file)}\\)$`, "u"),
        ),
      ]);
    }).pipe(Effect.scoped),
  );

  it("shows the mention example of write-plugin as the fixture plugin that the repo type checks", async () => {
    const skill = await Bun.file(
      import.meta.dirname.replace(/src$/u, "skills/write-plugin/SKILL.md"),
    ).text();
    const blocks = [...skill.matchAll(/^```ts\n(.+?)^```$/gmsu)].map(([, code = ""]) => code);
    const fixture = (file: string) =>
      Bun.file(
        import.meta.dirname.replace(/guide\/src$/u, `ui/test/fixtures/tickets-ui/src/${file}`),
      ).text();
    expect(blocks.at(-2)).toBe(
      (await fixture("index.ts")).replace("  defaultEnabled: false,\n", ""),
    );
    expect(blocks.at(-1)).toBe(await fixture("ui.ts"));
  });
});
