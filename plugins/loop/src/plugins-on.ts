import * as Effect from "effect/Effect";
import { ActionFailed, Hooks, Kernel } from "@usepico/kernel-api";
import type { SessionId } from "@usepico/transcript/api";
import { LoopApi } from "./api.ts";

export const pluginsOn = (session: SessionId) =>
  Kernel.plugins.pipe(
    Effect.flatMap((plugins) =>
      Hooks.run(LoopApi.hooks.plugins, { session, plugins }, { plugins: "all" }),
    ),
    Effect.map(({ plugins }) => plugins),
    Effect.mapError(({ message }) => ActionFailed.failed(message)),
  );
