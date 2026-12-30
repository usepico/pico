import * as Effect from "effect/Effect";
import type * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import { type Daemon, Tabs, type UiPlugin } from "@usepico/ui/client";
import { conversationOf, type Members, newSession } from "../new-session.ts";

export const newSessionCommand = (
  members: Layer.Layer<Members, never, Daemon>,
): UiPlugin.Command<"pico/workspaces-ui/new-session"> => ({
  id: "pico/workspaces-ui/new-session",
  label: "New session",
  run: Effect.gen(function* () {
    const { all } = yield* Tabs;
    const { panel } = Option.getOrThrow(yield* Stream.runHead(all));
    const open = yield* newSession;
    return { ...conversationOf(yield* open(panel)), where: "tab" as const, focus: true as const };
  }).pipe(Effect.provide(members)),
});
