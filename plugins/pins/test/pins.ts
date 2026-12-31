// Runs pico/pins on a real kernel with the real pico/transcript and pico/loop, and pico/models
// scripted, beside a test plugin that calls their actions.
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import type * as Kernel from "@usepico/kernel";
import { type Script, withKernel } from "@usepico/kernel/testing";
import { Actions, Hooks, type Uses } from "@usepico/kernel-api";
import { loop } from "@usepico/loop";
import { LoopApi } from "@usepico/loop/api";
import { fable } from "@usepico/models/testing";
import { pins } from "@usepico/pins";
import { PinsApi } from "@usepico/pins/api";
import { transcript } from "@usepico/transcript";
import { SessionId } from "@usepico/transcript/api";

export { tempDir } from "@usepico/kernel/testing";
export { scriptedModels } from "@usepico/models/testing";

type Models = Pick<Kernel.Enabled, "definition">;

export interface Options {
  readonly dir?: string;
  readonly on?: boolean;
  readonly more?: Effect.Effect<void, never, Hooks | Uses<string>>;
}

// Runs script once every plugin is up, in dir or a temp directory, with pico/pins unless on is false.
export const asPins = <A>(models: Models, script: Script<A>, options: Options = {}) =>
  withKernel(
    [
      ["transcript", transcript],
      ["models", models.definition],
      ["loop", loop],
      ...(options.on === false ? [] : [["pins", pins] as const]),
    ],
    script,
    {
      ...(options.dir === undefined ? {} : { dir: options.dir }),
      ...(options.more === undefined ? {} : { handlers: options.more }),
    },
  );

export const A = SessionId.make("01KDVDNA006WS0A7AS7VS1T4TR");
export const B = SessionId.make("01KDVDNA006WS0A7AS7VS1T4TS");
export const C = SessionId.make("01KDVDNA006WS0A7AS7VS1T4T9");

export const made = (...sessions: ReadonlyArray<SessionId>) =>
  Effect.forEach(sessions, (id) =>
    Actions.call(LoopApi.actions.create, { id, cwd: "/tmp/w", model: fable }),
  );

export const pin = (session: SessionId, pinned: boolean) =>
  Actions.call(PinsApi.actions.pin, { session, pinned });

// The first list of a subscription to list.
export const firstList = Effect.scoped(
  Effect.flatMap(Actions.subscribe(PinsApi.actions.list, {}), (lists) =>
    Effect.flatMap(Stream.runHead(lists), (head) => Effect.orDie(Effect.fromOption(head))),
  ),
);
