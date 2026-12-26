import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SchemaTransformation from "effect/SchemaTransformation";
import * as Stream from "effect/Stream";
import { Action, ActionFailed, Plugin } from "@usepico/kernel-api";

const Crashing = Schema.String.pipe(
  Schema.decodeTo(
    Schema.String,
    SchemaTransformation.transformEffect({
      decode: (text) => Effect.as(Effect.die(new Error("the decoder crashed")), text),
      encode: (text) => Effect.succeed(text),
    }),
  ),
);

const Balking = Schema.String.pipe(
  Schema.decodeTo(
    Schema.String,
    SchemaTransformation.transformEffect({
      decode: (text) => Effect.as(Effect.interrupt, text),
      encode: (text) => Effect.succeed(text),
    }),
  ),
);

export const Broken = Plugin.api("test/broken", {
  actions: {
    items: Action.define({ description: "Fail.", stream: true, output: Schema.String }),
    odd: Action.define({
      description: "Stream a fraction as an integer.",
      stream: true,
      output: Schema.Int,
    }),
    crash: Action.define({ description: "Die.", stream: true, output: Schema.String }),
    leak: Action.define({
      description: "Stream one text; closing the setup's scope dies.",
      stream: true,
      output: Schema.String,
    }),
    // @effect-diagnostics-next-line schemaNumber:off -- this action streams NaN
    nan: Action.define({ description: "Stream NaN.", stream: true, output: Schema.Number }),
    balk: Action.define({
      description: "Stream the text; decoding the text interrupts itself.",
      stream: true,
      input: Schema.Struct({ text: Balking }),
      output: Schema.String,
    }),
    strict: Action.define({
      description: "Stream the text; decoding the text dies.",
      stream: true,
      input: Schema.Struct({ text: Crashing }),
      output: Schema.String,
    }),
  },
});
export const broken = Plugin.define(Broken, {
  setup: () =>
    Effect.succeed({
      items: {
        run: () =>
          Effect.succeed(
            Stream.concat(Stream.make("one"), Stream.fail(ActionFailed.failed("the feed broke"))),
          ),
      },
      odd: { run: () => Effect.succeed(Stream.make(1.5)) },
      crash: { run: () => Effect.succeed(Stream.die(new Error("the feed crashed"))) },
      leak: {
        run: () =>
          Effect.as(
            Effect.addFinalizer(() => Effect.die(new Error("the cleanup crashed"))),
            Stream.make("one"),
          ),
      },
      nan: { run: () => Effect.succeed(Stream.make(Number.NaN)) },
      balk: { run: ({ text }) => Effect.succeed(Stream.make(text)) },
      strict: { run: ({ text }) => Effect.succeed(Stream.make(text)) },
    }),
});
