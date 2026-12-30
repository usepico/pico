import * as Effect from "effect/Effect";
import * as Semaphore from "effect/Semaphore";
import { ActionFailed, Hooks, KernelApi, Paths, Plugin } from "@usepico/kernel-api";
import { LoopApi } from "@usepico/loop/api";
import { MentionsApi } from "@usepico/mentions/api";
import { type ToolGroup, ToolsApi } from "@usepico/tools/api";
import { FilesToolsApi, fileMention } from "./api.ts";
import { edit } from "./edit.ts";
import { find } from "./find/rank.ts";
import { findLimit } from "./api.ts";
import { makeWalks } from "./find/walks.ts";
import { localOf, placeOf } from "./paths.ts";
import { read } from "./read.ts";
import { sessionReads } from "./reads.ts";
import { write } from "./write.ts";

const tool = (name: "read" | "edit" | "write") =>
  ({
    tool: name,
    action: FilesToolsApi.actions[name].name,
    mode: "eager",
    context: ["cwd", "session"],
    outputField: "text",
  }) as const;

const filesGroup: ToolGroup = {
  group: "files",
  description: "Read, edit and write files.",
  tools: [
    { ...tool("read"), resume: FilesToolsApi.actions.read.name, imagesField: "images" },
    tool("edit"),
    tool("write"),
  ],
};

export const filesTools = Plugin.define(FilesToolsApi, {
  requires: [KernelApi, LoopApi, ToolsApi],
  setup: () =>
    Effect.gen(function* () {
      const home = yield* Paths.homedir;
      const readsOf = yield* sessionReads;
      const writes = yield* Semaphore.make(1);
      const writing = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
        writes.withPermit(Effect.uninterruptible(effect));
      yield* Hooks.on(
        ToolsApi.hooks.register,
        (groups) => Effect.succeed([...groups, filesGroup]),
        {
          stage: "extend",
        },
      );
      yield* Hooks.on(
        MentionsApi.hooks.expand,
        (items) =>
          Effect.succeed(
            items.map((item) =>
              item.type === fileMention && item.id.startsWith("/")
                ? { ...item, text: item.id }
                : item,
            ),
          ),
        { stage: "extend" },
      );
      yield* Hooks.on(
        ToolsApi.hooks["session-tools"],
        (value) =>
          Effect.map(
            Hooks.run(FilesToolsApi.hooks.readers, [], { plugins: value.plugins }),
            (readers) => ({
              ...value,
              groups: value.groups.map((group) => ({
                ...group,
                tools: group.tools.map((each) =>
                  each.tool === "read" && readers.length > 0
                    ? {
                        ...each,
                        description: [
                          each.description ?? FilesToolsApi.actions.read.description,
                          `Also reads: ${readers.map(({ reads }) => reads).join("; ")}.`,
                        ].join(" "),
                      }
                    : each,
                ),
              })),
            }),
          ),
        { stage: "extend" },
      );
      const listingOf = yield* makeWalks(home);
      return {
        find: {
          run: ({ folder, query, limit = findLimit.default }) => {
            const root = localOf({ home, cwd: undefined }, folder);
            return root === undefined
              ? Effect.fail(
                  ActionFailed.failed(
                    `${folder} is not an absolute path. Give the absolute path of a folder.`,
                  ),
                )
              : Effect.flatMap(listingOf(root), (listing) =>
                  Effect.map(find(listing, query, limit), (found) => ({
                    matches: found.hits.map((hit) => ({
                      path: `${root === "/" ? "" : root}/${hit.inside}`,
                      ...hit,
                    })),
                    more: found.more,
                    complete: listing.complete,
                  })),
                );
          },
        },
        read: {
          run: ({ cwd, session, raw = false, ...input }) =>
            Effect.gen(function* () {
              const place = yield* placeOf(home, cwd);
              return yield* read(place, yield* readsOf(session), session, { ...input, raw });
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

export default filesTools;
