import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as TestClock from "effect/testing/TestClock";
import { Actions, Hooks, Plugin, type PluginName } from "@usepico/kernel-api";
import { ImageHash } from "@usepico/images/api";
import { LoopApi, type ReplyImage } from "@usepico/loop/api";
import { ModelsApi } from "@usepico/models/api";
import { type SessionId, TranscriptApi } from "@usepico/transcript/api";
import {
  answer,
  asUi,
  calls,
  fable,
  I1,
  I2,
  nextRequest,
  readAll,
  reply,
  runEnds,
  S1,
  S2,
  scriptedModels,
  shown,
  text,
  until,
  untilSleeping,
} from "../test/loop.ts";

const { archive, create, render, send } = LoopApi.actions;
const remove = LoopApi.actions.delete;
const pluginsOn = LoopApi.actions["plugins-on"];

const PrintApi = Plugin.api("acme/print", {});

const shot = (session: SessionId): ReplyImage => ({
  path: "/tmp/shot.png",
  session,
  hash: ImageHash.make("a".repeat(64)),
  mime: "image/png",
  width: 40,
  height: 20,
});

// acme/print adds a system part, an image to each reply and a result to each tool call, and puts
// each archived and deleted hook it handles in cleaned.
const printPlugin = () => {
  const cleaned: Array<string> = [];
  const definition = Plugin.define(PrintApi, {
    setup: () =>
      Effect.gen(function* () {
        yield* Hooks.on(
          LoopApi.hooks.request,
          (request) =>
            Effect.succeed({
              ...request,
              system: [...request.system, { priority: 100, text: "You can print." }],
            }),
          { stage: "extend" },
        );
        yield* Hooks.on(
          LoopApi.hooks.reply,
          (value) => Effect.succeed({ ...value, images: [...value.images, shot(value.session)] }),
          { stage: "extend" },
        );
        yield* Hooks.on(
          LoopApi.hooks["tool-call"],
          (value) => Effect.succeed({ ...value, result: { failed: false, text: "printed" } }),
          { stage: "extend" },
        );
        yield* Hooks.on(
          LoopApi.hooks.archived,
          (value) => Effect.sync(() => (cleaned.push(`archived ${value.session}`), value)),
          { stage: "extend" },
        );
        yield* Hooks.on(
          LoopApi.hooks.deleted,
          (value) => Effect.sync(() => (cleaned.push(`deleted ${value.session}`), value)),
          { stage: "extend" },
        );
      }),
  });
  return { plugin: { definition }, cleaned };
};

type TakenOut = Effect.Effect<ReadonlyArray<PluginName>, string>;

// A plugins handler of test/ui that takes out what `now` holds for the session, beside a request
// handler of test/ui that adds a system part. told keeps plugins, sorted, of each request and tool
// call test/ui handles.
const switching = () => {
  const now = new Map<SessionId, TakenOut>();
  const told: Array<ReadonlyArray<PluginName>> = [];
  const more = () =>
    Effect.all(
      [
        Hooks.on(
          LoopApi.hooks.plugins,
          (value) =>
            Effect.map(now.get(value.session) ?? Effect.succeed([]), (takenOut) => ({
              ...value,
              plugins: value.plugins.filter((plugin) => !takenOut.includes(plugin)),
            })),
          { stage: "filter" },
        ),
        Hooks.on(
          LoopApi.hooks.request,
          (request) =>
            Effect.sync(() => {
              told.push(request.plugins.toSorted());
              return {
                ...request,
                system: [...request.system, { priority: 200, text: "Be brief." }],
              };
            }),
          { stage: "extend" },
        ),
        Hooks.on(
          LoopApi.hooks["tool-call"],
          (value) => Effect.sync(() => (told.push(value.plugins.toSorted()), value)),
          { stage: "extend" },
        ),
      ],
      { discard: true },
    );
  return { now, told, more };
};

const noPrint: TakenOut = Effect.succeed([PrintApi.name]);
const unknown: TakenOut = Effect.fail("the profiles are gone");

const say = (session: SessionId, id: typeof I1) =>
  Effect.gen(function* () {
    yield* Actions.call(create, { id: session, cwd: "/tmp/w", model: fable });
    yield* Actions.call(send, { session, id, text: "打印机打印不了" });
  });

const print = calls("print", { copies: 2 });

const after = (entries: Parameters<typeof shown>[0]) =>
  shown(entries).flatMap(({ kind, data }) =>
    kind === "model-result" || kind === "tool-result" || kind === "run-end" ? [data] : [],
  );

const failureOf = <A, E extends { readonly message: string }, R>(call: Effect.Effect<A, E, R>) =>
  Effect.map(Effect.result(call), (result) =>
    result._tag === "Failure" ? result.failure.message : "answered",
  );

const others = [LoopApi.name, ModelsApi.name, TranscriptApi.name, "test/ui"].toSorted();
const every = [PrintApi.name, ...others];

const listFailed =
  "the hook pico/loop/plugins failed, because the handler of test/ui failed; the details are in pico's log";

describe("a plugin the plugins hook takes out for a session", () => {
  it.effect(
    "handles no request, reply or tool call of that session, while other plugins do, and handles those of another session",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        const { now, more } = switching();
        now.set(S1, noPrint);
        const run = (session: SessionId, id: typeof I1) =>
          Effect.gen(function* () {
            yield* say(session, id);
            const { input } = yield* answer(models, print);
            yield* answer(models, text("好"));
            const [printed, called, said] = after(yield* until(session, runEnds(1)));
            const rendered = yield* Actions.call(render, { session });
            return {
              listed: (yield* Actions.call(pluginsOn, { session })).toSorted(),
              sent: input.system,
              rendered: "system" in rendered ? rendered.system : rendered,
              printed,
              called,
              said,
            };
          });
        const seen = yield* asUi(models, Effect.all([run(S1, I1), run(S2, I2)]), {
          acme: printPlugin().plugin,
          more,
        });
        expect(seen).toStrictEqual([
          {
            listed: others,
            sent: ["Be brief."],
            rendered: ["Be brief."],
            printed: expect.not.objectContaining({ images: expect.anything() }),
            called: expect.objectContaining({
              call: "call_1",
              failed: true,
              text: "no plugin ran the tool print",
            }),
            said: expect.not.objectContaining({ images: expect.anything() }),
          },
          {
            listed: every,
            sent: ["You can print.", "Be brief."],
            rendered: ["You can print.", "Be brief."],
            printed: expect.objectContaining({ images: [shot(S2)] }),
            called: expect.objectContaining({ call: "call_1", failed: false, text: "printed" }),
            said: expect.objectContaining({ images: [shot(S2)] }),
          },
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "handles the reply of a request sent before the hook took it out, and not that reply's tool calls or the next request",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        const { now, more } = switching();
        const { entries, next } = yield* asUi(
          models,
          Effect.gen(function* () {
            yield* say(S1, I1);
            const first = yield* nextRequest(models);
            now.set(S1, noPrint);
            yield* reply(first, print);
            const { input } = yield* answer(models, text("好"));
            return { entries: after(yield* until(S1, runEnds(1))), next: input };
          }),
          { acme: printPlugin().plugin, more },
        );
        expect(entries.slice(0, 2)).toStrictEqual([
          expect.objectContaining({ images: [shot(S1)] }),
          expect.objectContaining({
            call: "call_1",
            failed: true,
            text: "no plugin ran the tool print",
          }),
        ]);
        expect(next.system).toStrictEqual(["Be brief."]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "is missing from plugins of the request and the tool call other plugins handle, which hold every other plugin that is on, and plugins is in neither the request the model gets nor a render",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        const { now, told, more } = switching();
        const { sent, rendered } = yield* asUi(
          models,
          Effect.gen(function* () {
            yield* say(S1, I1);
            const first = yield* nextRequest(models);
            now.set(S1, noPrint);
            yield* reply(first, print);
            const { input } = yield* answer(models, text("好"));
            yield* until(S1, runEnds(1));
            return { sent: input, rendered: yield* Actions.call(render, { session: S1 }) };
          }),
          { acme: printPlugin().plugin, more },
        );
        expect(told).toStrictEqual([every, others, others, others]);
        const keys = ["cacheKey", "messages", "model", "system", "tail", "tools"];
        expect(Object.keys(sent).toSorted()).toStrictEqual(keys);
        expect(Object.keys(rendered).toSorted()).toStrictEqual([...keys, "through"].toSorted());
      }).pipe(Effect.scoped),
  );

  it.effect("still handles the archived and deleted hooks of the session", () =>
    Effect.gen(function* () {
      const models = yield* scriptedModels;
      const { now, more } = switching();
      now.set(S1, noPrint);
      const { plugin, cleaned } = printPlugin();
      yield* asUi(
        models,
        Effect.gen(function* () {
          yield* Actions.call(create, { id: S1, cwd: "/tmp/w", model: fable });
          yield* Actions.call(archive, { session: S1, archived: true });
          yield* Actions.call(remove, { session: S1 });
        }),
        { acme: plugin, more },
      );
      expect(cleaned).toStrictEqual([`archived ${S1}`, `deleted ${S1}`]);
    }).pipe(Effect.scoped),
  );
});

describe("a plugins hook that fails", () => {
  it.effect(
    "ends the run Failed with an error that names the hook and the plugin before a request goes out, and fails a render and plugins-on with it",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        const { now, more } = switching();
        now.set(S1, unknown);
        const seen = yield* asUi(
          models,
          Effect.gen(function* () {
            yield* say(S1, I1);
            return {
              entries: after(yield* until(S1, runEnds(1))),
              render: yield* failureOf(Actions.call(render, { session: S1 })),
              listed: yield* failureOf(Actions.call(pluginsOn, { session: S1 })),
            };
          }),
          { acme: printPlugin().plugin, more },
        );
        expect(seen).toStrictEqual({
          entries: [{ _tag: "Failed", error: listFailed }],
          render: listFailed,
          listed: listFailed,
        });
        expect(models.seen).toStrictEqual([]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "once the model has answered, leaves the reply written and ends the run Failed at its tool call, which no plugin runs",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        const { now, more } = switching();
        const entries = yield* asUi(
          models,
          Effect.gen(function* () {
            yield* say(S1, I1);
            const first = yield* nextRequest(models);
            now.set(S1, unknown);
            yield* reply(first, print);
            yield* until(S1, runEnds(1));
            return yield* readAll(S1);
          }),
          { acme: printPlugin().plugin, more },
        );
        expect(after(entries)).toStrictEqual([
          expect.objectContaining({ content: print.content, images: [shot(S1)] }),
          { _tag: "Failed", error: listFailed },
        ]);
      }).pipe(Effect.scoped),
  );
});

describe("pico/loop/plugins-on", () => {
  it.effect("waits for a handler that takes 9 seconds, within the 10 a handler has", () =>
    Effect.gen(function* () {
      const models = yield* scriptedModels;
      const { now, more } = switching();
      const asked = yield* Deferred.make<void>();
      now.set(
        S1,
        Effect.andThen(Deferred.succeed(asked, undefined), Effect.delay(noPrint, "9 seconds")),
      );
      const listed = yield* asUi(
        models,
        Effect.gen(function* () {
          const call = yield* Effect.forkChild(Actions.call(pluginsOn, { session: S1 }));
          yield* Deferred.await(asked);
          yield* untilSleeping(9000);
          yield* TestClock.adjust("9 seconds");
          return yield* Fiber.join(call);
        }),
        { acme: printPlugin().plugin, more },
      );
      expect(listed.toSorted()).toStrictEqual(others);
    }).pipe(Effect.scoped),
  );
});
