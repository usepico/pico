import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Semaphore from "effect/Semaphore";
import { Hooks, Plugin } from "@pico/kernel-api";
import { type ToolGroup, ToolsApi } from "@pico/plugin-tools/api";
import { FilesApi } from "./api.ts";
import { edit } from "./edit.ts";
import { placeOf } from "./paths.ts";
import { read } from "./read.ts";
import { sessionReads } from "./reads.ts";
import { write } from "./write.ts";

const tool = (name: "read" | "edit" | "write") =>
  ({
    tool: name,
    action: FilesApi.actions[name].name,
    mode: "eager",
    context: ["cwd", "session"],
    text: "text",
  }) as const;

const filesGroup: ToolGroup = {
  group: "files",
  description: "Read, edit and write files.",
  tools: [tool("read"), tool("edit"), tool("write")],
};

export interface FilesOptions {
  readonly home?: string;
}

export const filesPlugin = (options: FilesOptions = {}) =>
  Plugin.define(FilesApi, {
    requires: [ToolsApi],
    setup: () =>
      Effect.gen(function* () {
        const home = options.home ?? (yield* Config.String("HOME"));
        const readsOf = yield* sessionReads;
        const writes = yield* Semaphore.make(1);
        const writing = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
          writes.withPermit(Effect.uninterruptible(effect));
        yield* Hooks.on(ToolsApi.hooks.expose, (groups) => Effect.succeed([...groups, filesGroup]));
        return {
          read: {
            run: ({ cwd, session, ...input }) =>
              Effect.gen(function* () {
                const place = yield* placeOf(home, cwd);
                const { store } = yield* readsOf(session);
                return yield* read(place, store, input);
              }).pipe(Effect.scoped),
          },
          edit: {
            run: ({ cwd, session, input }) =>
              Effect.gen(function* () {
                const place = yield* placeOf(home, cwd);
                return yield* writing(edit(place, yield* readsOf(session), input));
              }).pipe(Effect.scoped),
          },
          write: {
            run: ({ cwd, session, ...input }) =>
              Effect.gen(function* () {
                const place = yield* placeOf(home, cwd);
                return yield* writing(write(place, yield* readsOf(session), input));
              }).pipe(Effect.scoped),
          },
        };
      }),
  });

export default filesPlugin();
