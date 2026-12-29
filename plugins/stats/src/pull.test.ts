import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Schema from "effect/Schema";
import { Action, Hooks, Plugin } from "@usepico/kernel-api";
import { boot, record, report, scriptedModels, source, tempDir, used } from "../test/stats.ts";
import { readRequests, StatsApi } from "./api.ts";

describe("reading the sources", () => {
  it.effect(
    "counts every request once when two reports run at the same time on an empty database",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models = yield* scriptedModels;
        const images = source(
          "acme/images",
          ["1", "2", "3", "4", "5"].map((id) => record(id, 1_000, Number(id))),
        );
        const [first, second] = yield* boot(
          { dir, models, sources: [images.mount] },
          Effect.all([report({}), report({})], { concurrency: 2 }),
        );
        expect(first).toStrictEqual(second);
        expect(first.rows).toStrictEqual([{ requests: 5, usage: used(15, 0) }]);
        expect(images.reads.filter((after) => after === null)).toHaveLength(1);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "goes on from the last page it stored when a report is stopped in the middle of a read, and counts each request once",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models = yield* scriptedModels;
        const gate = yield* Deferred.make<void>();
        const reached = yield* Deferred.make<void>();
        const images = source(
          "acme/images",
          ["1", "2", "3", "4", "5"].map((id) => record(id, 1_000, Number(id))),
          2,
          (after) =>
            after === "4"
              ? Effect.andThen(Deferred.succeed(reached, undefined), Deferred.await(gate))
              : Effect.void,
        );
        const answers = yield* boot(
          { dir, models, sources: [images.mount] },
          Effect.gen(function* () {
            const cut = yield* Effect.forkChild(report({}));
            yield* Deferred.await(reached);
            yield* Fiber.interrupt(cut);
            yield* Deferred.succeed(gate, undefined);
            images.reads.length = 0;
            return yield* report({});
          }),
        );
        expect(answers.rows).toStrictEqual([{ requests: 5, usage: used(15, 0) }]);
        expect(images.reads).toStrictEqual(["4", "5"]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "names a source whose read answers records it answered before, instead of asking it for ever",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models = yield* scriptedModels;
        const Api = Plugin.api("acme/stuck", { actions: { requests: readRequests } });
        const stuck = Plugin.define(Api, {
          setup: () =>
            Effect.gen(function* () {
              yield* Hooks.on(
                StatsApi.hooks.sources,
                (all) =>
                  Effect.succeed([...all, { kind: "request", action: Api.actions.requests.name }]),
                { stage: "extend" },
              );
              return { requests: { run: () => Effect.succeed([record("1")]) } };
            }),
        });
        const answered = yield* boot(
          { dir, models, sources: [["acme-stuck", stuck]] },
          report({ by: ["source"] }),
        );
        expect(answered.rows).toMatchObject([{ source: "acme/stuck", requests: 1 }]);
        expect(answered.failed).toMatchObject([{ source: "acme/stuck" }]);
      }).pipe(Effect.scoped),
  );

  it.effect("names a source whose read answers something that is not request records", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      const models = yield* scriptedModels;
      const Api = Plugin.api("acme/odd", {
        actions: {
          requests: Action.define({
            description: "x",
            input: Schema.Struct({ after: Schema.NullOr(Schema.String) }),
            output: Schema.Array(Schema.Struct({ id: Schema.Finite })),
          }),
        },
      });
      const odd = Plugin.define(Api, {
        setup: () =>
          Effect.gen(function* () {
            yield* Hooks.on(
              StatsApi.hooks.sources,
              (all) =>
                Effect.succeed([...all, { kind: "request", action: Api.actions.requests.name }]),
              { stage: "extend" },
            );
            return { requests: { run: () => Effect.succeed([{ id: 1 }]) } };
          }),
      });
      const answered = yield* boot({ dir, models, sources: [["acme-odd", odd]] }, report({}));
      expect(answered).toStrictEqual({
        rows: [],
        failed: [{ source: "acme/odd", message: expect.stringContaining("not request records") }],
      });
    }).pipe(Effect.scoped),
  );

  it.effect("names a source whose request holds both usage and an error", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      const models = yield* scriptedModels;
      const Api = Plugin.api("acme/both", {
        actions: {
          requests: Action.define({
            description: "x",
            input: Schema.Struct({ after: Schema.NullOr(Schema.String) }),
            output: Schema.Array(Schema.Json),
          }),
        },
      });
      const both = Plugin.define(Api, {
        setup: () =>
          Effect.gen(function* () {
            yield* Hooks.on(
              StatsApi.hooks.sources,
              (all) =>
                Effect.succeed([...all, { kind: "request", action: Api.actions.requests.name }]),
              { stage: "extend" },
            );
            return {
              requests: {
                run: ({ after }: { after: string | null }) =>
                  Effect.succeed(after === null ? [{ ...record("1"), error: "Transient" }] : []),
              },
            };
          }),
      });
      const answered = yield* boot({ dir, models, sources: [["acme-both", both]] }, report({}));
      expect(answered).toStrictEqual({
        rows: [],
        failed: [{ source: "acme/both", message: expect.stringContaining("not request records") }],
      });
    }).pipe(Effect.scoped),
  );
});
