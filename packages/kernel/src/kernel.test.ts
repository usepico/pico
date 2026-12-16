import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import {
  Action,
  CallId,
  type CatalogEntry,
  Hooks,
  Kernel,
  KernelApi,
  type Outcome,
  Plugin,
} from "@usepico/kernel-api";
import { DriverApi, drive, forkOnStart } from "../test/drive.ts";
import { errors } from "../test/errors.ts";
import { entry, type Lines, requiring } from "../test/plugins.ts";
import { work, WorkApi } from "../test/work.ts";

const Missing = Plugin.api("test/missing", {});

const invalid = (message: string) => ({ _tag: "Failure", code: "invalid", message });
const failed = (message: string) => ({ _tag: "Failure", code: "failed", message });

describe("Kernel.call", () => {
  it.effect(
    "returns every outcome as a value: success, invalid for an unknown name, a stream query or an input that does not decode, failed for a handler's failure, defect, an output that does not encode, or one that JSON cannot represent",
    () =>
      Effect.gen(function* () {
        const logs: Lines = [];
        const done = yield* Deferred.make<ReadonlyArray<Outcome>>();
        const driver = Plugin.define(DriverApi, {
          requires: [KernelApi],
          setup: forkOnStart(
            Effect.flatMap(
              Effect.all([
                Kernel.call("test/work/echo", { text: "hi" }),
                Kernel.call("test/work/nope", {}),
                Kernel.call("Test Work", {}),
                Kernel.call("test/work/ticks", {}),
                Kernel.call("test/work/echo", { text: 1 }),
                Kernel.call("test/work/echo", { text: "hi", loud: true }),
                Kernel.call("test/work/echo", "hi"),
                Kernel.call("test/work/fail", {}),
                Kernel.call("test/work/crash", {}),
                Kernel.call("test/work/odd", {}),
                Kernel.call("test/work/huge", {}),
                Kernel.call("test/work/fussy", {}, { id: CallId.make("f1") }),
                Kernel.call("test/work/fussy", {}, { id: CallId.make("f1") }),
              ]),
              (outcomes) => Deferred.succeed(done, outcomes),
            ),
          ),
        });
        const outcomes = yield* drive([entry(work([])), entry(driver)], done).pipe(
          Effect.provide(errors(logs)),
        );
        expect(outcomes).toStrictEqual([
          { _tag: "Success", output: { text: "hi" } },
          invalid("action test/work/nope not found: no plugin that is on defines it"),
          invalid("action Test Work not found: no plugin that is on defines it"),
          invalid(
            "test/work/ticks streams its output, so it cannot be called; subscribe to it instead",
          ),
          invalid('invalid input for test/work/echo: Expected string at ["text"]'),
          invalid('invalid input for test/work/echo: Expected no excess property at ["loud"]'),
          invalid("invalid input for test/work/echo: Expected object"),
          failed("the disk is full"),
          failed("test/work/crash failed with an unexpected error; the details are in pico's log"),
          failed(
            "test/work/odd returned an output that does not match its output schema: Expected an integer",
          ),
          failed(
            "test/work/huge returned an output that JSON cannot represent, such as NaN or Infinity",
          ),
          failed("test/work/fussy failed with an unexpected error; the details are in pico's log"),
          failed("test/work/fussy failed with an unexpected error; the details are in pico's log"),
        ]);
        expect(logs).toStrictEqual([
          "test/work/crash failed with a defect: the handler crashed",
          "test/work/fussy failed with a defect: the timeout is unreadable",
          "test/work/fussy failed with a defect: the timeout is unreadable",
        ]);
      }),
  );

  it.effect(
    "finds only the actions of plugins that are on, and gives a plugin that does not require KernelApi no Kernel",
    () =>
      Effect.gen(function* () {
        const Off = Plugin.api("test/off", {
          actions: { ping: Action.query({ description: "Ping.", output: Schema.String }) },
        });
        const off = requiring(
          Plugin.define(Off, {
            setup: () => Effect.succeed({ ping: { run: () => Effect.succeed("pong") } }),
          }),
          Missing,
        );
        const kernels: Array<boolean> = [];
        const done = yield* Deferred.make<Outcome>();
        const Plain = Plugin.api("test/plain", {});
        const plain = Plugin.define(Plain, {
          setup: () =>
            Hooks.on(
              KernelApi.hooks.started,
              () =>
                Effect.map(Effect.serviceOption(Kernel), (kernel) => {
                  kernels.push(Option.isSome(kernel));
                }),
              { stage: "extend" },
            ),
        });
        const driver = Plugin.define(DriverApi, {
          requires: [KernelApi],
          setup: forkOnStart(
            Effect.flatMap(Kernel.call(Off.actions.ping.name, {}), (outcome) =>
              Deferred.succeed(done, outcome),
            ),
          ),
        });
        expect(yield* drive([entry(off), entry(plain), entry(driver)], done)).toStrictEqual(
          invalid("action test/off/ping not found: no plugin that is on defines it"),
        );
        expect(kernels).toStrictEqual([false]);
      }),
  );
});

describe("Kernel.catalog", () => {
  it.effect(
    "lists every action of every plugin that is on, by name, with its JSON Schema input",
    () =>
      Effect.gen(function* () {
        const Late = Plugin.api("test/late", {
          actions: {
            zap: Action.command({
              description: "Zap.",
              input: Schema.Struct({ target: Schema.String }),
              output: Schema.String,
            }),
            ask: Action.query({ description: "Ask.", output: Schema.String }),
          },
        });
        const late = Plugin.define(Late, {
          setup: () =>
            Effect.succeed({
              zap: { run: () => Effect.succeed("zapped") },
              ask: { run: () => Effect.succeed("asked") },
            }),
        });
        const Off = Plugin.api("test/off", {
          actions: { ping: Action.query({ description: "Ping.", output: Schema.String }) },
        });
        const off = requiring(
          Plugin.define(Off, {
            setup: () => Effect.succeed({ ping: { run: () => Effect.succeed("pong") } }),
          }),
          Missing,
        );
        const done = yield* Deferred.make<ReadonlyArray<CatalogEntry>>();
        const driver = Plugin.define(DriverApi, {
          requires: [KernelApi],
          setup: forkOnStart(Effect.flatMap(Kernel.catalog, (all) => Deferred.succeed(done, all))),
        });
        const catalog = yield* drive(
          [entry(off), entry(late), entry(work([])), entry(driver)],
          done,
        );
        expect(catalog.map(({ name }) => name)).toStrictEqual([
          "test/late/ask",
          "test/late/zap",
          ...Object.values(WorkApi.actions)
            .map(({ name }) => name)
            .toSorted(),
        ]);
        expect(catalog.filter(({ plugin }) => plugin === Late.name)).toStrictEqual([
          {
            name: "test/late/ask",
            plugin: "test/late",
            kind: "query",
            description: "Ask.",
            input: { type: "object", additionalProperties: false },
            stream: false,
          },
          {
            name: "test/late/zap",
            plugin: "test/late",
            kind: "command",
            description: "Zap.",
            input: {
              type: "object",
              properties: { target: { type: "string" } },
              required: ["target"],
              additionalProperties: false,
            },
            stream: false,
          },
        ]);
        expect(catalog.find(({ name }) => name === WorkApi.actions.ticks.name)?.stream).toBe(true);
      }),
  );
});
