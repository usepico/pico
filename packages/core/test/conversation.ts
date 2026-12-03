import * as Effect from "effect/Effect";
import * as Logger from "effect/Logger";
import * as Schema from "effect/Schema";
import { Action, Plugin, Sessions } from "@pico/plugin-api";
import { input, sessionId } from "./fixtures.ts";
import { echo } from "./plugins.ts";
import { probe } from "./probe.ts";
import { type Answer, models, runEnds, scripted, transcriptOnce } from "./scripted.ts";

export const s1 = sessionId("S1");

export const Tools = Plugin.api("test/tools", {
  actions: {
    whoami: Action.query({
      description: "Return the call as its handler sees it.",
      expose: "eager",
      session: true,
      input: Schema.Struct({}),
      output: Schema.Struct({
        id: Schema.String,
        session: Schema.String,
        by: Schema.Json,
        root: Schema.Json,
      }),
    }),
    gauge: Action.query({
      description: "Read the toner gauge.",
      expose: "eager",
      input: Schema.Struct({}),
      output: Schema.Struct({ level: Schema.Number }),
    }),
    peek: Action.query({
      description: "Only for plugins.",
      expose: "never",
      input: Schema.Struct({}),
      output: Schema.Struct({}),
    }),
  },
});

export const tools = Plugin.define(Tools, {
  setup: () =>
    Effect.succeed({
      whoami: {
        run: (_input, { id, session, by, root }) => Effect.succeed({ id, session, by, root }),
      },
      gauge: { run: () => Effect.succeed({ level: Number.NaN }) },
      peek: { run: () => Effect.succeed({}) },
    }),
});

export const conversation = (
  answers: ReadonlyArray<Answer>,
  plugins: Parameters<typeof probe>[0]["plugins"] = [tools, echo],
) =>
  Effect.gen(function* () {
    const provider = yield* scripted();
    yield* provider.answer(...answers);
    return {
      provider,
      layer: probe({ plugins: [provider.plugin, models(), ...(plugins ?? [])] }),
    };
  });

export const firstRun = Effect.gen(function* () {
  yield* Sessions.create({ id: s1, cwd: "/work/S1" });
  yield* Sessions.send(s1, input("N1", "Is the printer back?"));
  return yield* transcriptOnce(s1, runEnds(1));
});

export const errors = <A, E, R>(body: (logs: ReadonlyArray<string>) => Effect.Effect<A, E, R>) => {
  const logs: string[] = [];
  const collector = Logger.make<unknown, void>(({ logLevel, message }) => {
    if (logLevel === "Error") logs.push(String(Array.isArray(message) ? message[0] : message));
  });
  return Effect.provide(body(logs), Logger.layer([collector]));
};
