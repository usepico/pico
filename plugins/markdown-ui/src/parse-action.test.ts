import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { Actions, Plugin } from "@usepico/kernel-api";
import { withKernel } from "@usepico/kernel/testing";
import markdownUi from "@usepico/markdown-ui";
import { MarkdownUiApi } from "@usepico/markdown-ui/api";
import { UiApi } from "@usepico/ui/api";

it.effect("parses a text into its top level blocks, a fence with its lang and text", () =>
  withKernel(
    [
      ["ui", Plugin.define(UiApi, { setup: () => Effect.succeed({}) })],
      ["markdown-ui", markdownUi],
    ],
    Effect.gen(function* () {
      const blocks = yield* Actions.call(MarkdownUiApi.actions.parse, {
        text: "# Title\n\n```mermaid\nA --> B\n```",
      });
      expect(blocks).toStrictEqual([
        {
          key: "0",
          type: "pico/markdown-ui/heading",
          data: { level: 1, children: [{ kind: "text", text: "Title" }] },
        },
        { key: "1", type: "pico/markdown-ui/code", data: { lang: "mermaid", text: "A --> B" } },
      ]);
    }),
  ),
);
