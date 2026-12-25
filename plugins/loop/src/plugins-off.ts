import * as Effect from "effect/Effect";
import { ActionFailed, Hooks } from "@usepico/kernel-api";
import type { SessionId } from "@usepico/transcript/api";
import { LoopApi } from "./api.ts";

export const pluginsOff = (session: SessionId) =>
  Hooks.run(LoopApi.hooks.off, { session, plugins: [] }).pipe(
    Effect.map(({ plugins }) => plugins),
    Effect.mapError(({ message }) => ActionFailed.failed(message)),
  );
