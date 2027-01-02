import * as Effect from "effect/Effect";
import { Plugin } from "@usepico/kernel-api";
import { UiApi } from "@usepico/ui/api";
import { MarkdownUiApi } from "./api.ts";
import { destinations } from "./destinations.ts";
import { parse } from "./parse.ts";

export const markdownUi = Plugin.define(MarkdownUiApi, {
  requires: [UiApi],
  setup: () =>
    Effect.succeed({
      parse: { run: ({ text }) => Effect.succeed(parse(text)) },
      destinations: { run: ({ texts }) => Effect.succeed(destinations(texts)) },
    }),
});

export default markdownUi;
