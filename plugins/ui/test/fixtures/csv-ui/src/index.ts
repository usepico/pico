import * as Effect from "effect/Effect";
import { ActionName, Hooks, Paths, Plugin } from "@usepico/kernel-api";
import { LoopApi } from "@usepico/loop/api";
import { MarkdownUiApi, replyEmbeds } from "@usepico/markdown-ui/api";
import { CsvUiApi, csvTable } from "./api.ts";

const rowsOf = (file: string) =>
  Effect.promise(async () => {
    const source = Bun.file(file);
    if (!file.endsWith(".csv") || !(await source.exists())) return undefined;
    if (file.endsWith("broken.csv")) return { rows: "not a table" };
    const lines = (await source.text()).trim().split("\n");
    return { rows: lines.map((line) => line.split(",")) };
  });

export default Plugin.define(CsvUiApi, {
  requires: [MarkdownUiApi],
  setup: () =>
    Effect.gen(function* () {
      yield* Hooks.on(
        LoopApi.hooks.reply,
        replyEmbeds({
          type: ActionName.make(csvTable),
          homedir: yield* Paths.homedir,
          embed: rowsOf,
        }),
        { stage: "extend" },
      );
      // An embed of a web address, which markdown-ui must still draw as a link.
      yield* Hooks.on(
        LoopApi.hooks.reply,
        (reply) => {
          const web = reply.content.flatMap((part) =>
            part.type === "text" ? (part.text.match(/https?:[^)\s]+/u) ?? []) : [],
          )[0];
          return Effect.succeed(
            web === undefined || reply.embeds.some((embed) => embed.path === web)
              ? reply
              : {
                  ...reply,
                  embeds: [
                    ...reply.embeds,
                    { path: web, type: ActionName.make(csvTable), data: { rows: [["web"]] } },
                  ],
                },
          );
        },
        { stage: "extend" },
      );
      return {};
    }),
});
