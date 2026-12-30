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
      return {};
    }),
});
