// Runs pico/titles on a real kernel with the real pico/transcript and pico/loop, and pico/models
// scripted, beside a test plugin that calls their actions.
import * as Effect from "effect/Effect";
import type * as Kernel from "@usepico/kernel";
import { type Script, withKernel } from "@usepico/kernel/testing";
import {
  Actions,
  type HandlerServices,
  Hooks,
  type Kernel as KernelService,
  KernelApi,
  type Uses,
} from "@usepico/kernel-api";
import { loop } from "@usepico/loop";
import { InputId, LoopApi } from "@usepico/loop/api";
import { fable } from "@usepico/models/testing";
import { titles } from "@usepico/titles";
import { TitlesApi } from "@usepico/titles/api";
import { transcript } from "@usepico/transcript";
import { SessionId, type TranscriptApi } from "@usepico/transcript/api";

export { tempDir } from "@usepico/kernel/testing";
export { fable, scriptedModels } from "@usepico/models/testing";

export const S1 = SessionId.make("01KDVDNA006WS0A7AS7VS1T4TR");
export const S2 = SessionId.make("01KDVDNA006WS0A7AS7VS1T4TS");
export const S3 = SessionId.make("01KDVDNA006WS0A7AS7VS1T4TT");
export const S9 = SessionId.make("01KDVDNA006WS0A7AS7VS1T4T9");
export const I1 = InputId.make("01KDVDNAZ9GMVY4WD7SY5WWXHK");
export const I2 = InputId.make("01KDVDNAZFKHP1DQ6EJXHTHPZS");
export const I3 = InputId.make("01KDVDNB2B3W6KX8M3RXZ0Q4QT");

type Models = Pick<Kernel.Enabled, "definition" | "settings">;

export interface Options {
  readonly dir?: string;
  readonly more?: () => Effect.Effect<
    void,
    never,
    Hooks | Uses<typeof TitlesApi.name> | Uses<typeof TranscriptApi.name>
  >;
  readonly transcript?: typeof transcript;
}

// Runs script on a kernel with pico/transcript, models, pico/loop and pico/titles, in dir or a temp
// directory, once every plugin is up.
export const asTitles = <A>(models: Models, script: Script<A>, options: Options = {}) =>
  withKernel(
    [
      ["transcript", options.transcript ?? transcript],
      ["models", models.definition, models.settings],
      ["loop", loop],
      ["titles", titles],
    ],
    script,
    {
      ...(options.dir === undefined ? {} : { dir: options.dir }),
      ...(options.more === undefined ? {} : { handlers: options.more() }),
    },
  );

// Lets every other fiber take many turns, for a check that something did not happen.
export const settle = Effect.repeat(Effect.yieldNow, { times: 100 });

type ActionCall = (typeof KernelApi.hooks)["action-call"]["value"]["Type"];

// Registers a pico/kernel/action-call handler in extend.
export const onActionCall = <R extends HandlerServices | KernelService | Uses<string>>(
  handler: (value: ActionCall) => Effect.Effect<ActionCall, unknown, R>,
) => Hooks.on(KernelApi.hooks["action-call"], handler, { stage: "extend" });

export const made = (id: SessionId) =>
  Actions.call(LoopApi.actions.create, { id, cwd: "/tmp/w", model: fable });
