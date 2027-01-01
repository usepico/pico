import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import { saying } from "../pico.ts";
import type { PluginShots } from "./define.ts";

const id = (n: number) => `01KDVDNA006WS0A7AS7VS1T6H${n}`;

export const historyUi: PluginShots = {
  plugin: "history-ui",
  home: "own",
  size: { width: 900, height: 380 },
  prepare: (scene) =>
    Effect.gen(function* () {
      const billing = yield* scene.workspace("billing");
      const docs = yield* scene.workspace("docs");
      yield* billing.chat(id(1), saying("The webhook retries three times now."));
      yield* billing.chat(id(2), saying("Signatures are checked before the handler runs."));
      yield* docs.chat(id(3), saying("The events are listed in the guide."));
      const titles = [
        "Retry the webhook",
        "Sign the webhook payload",
        "Document the webhook events",
      ];
      for (const [n, title] of titles.entries())
        yield* scene.call("pico/titles/set", { session: id(n + 1), title });
      yield* scene.call("pico/loop/archive", { session: id(2), archived: true });
      yield* scene.clock((yield* Clock.currentTimeMillis) + 3.4 * 3_600_000);
    }),
  shots: [
    {
      name: "page",
      list: true,
      act: async (page) => {
        await page.getByRole("button", { name: "History" }).click();
        await page
          .getByRole("searchbox")
          .or(page.getByPlaceholder("Search titles and messages"))
          .fill("webhook");
      },
      wait: 'body:has-text("Document the webhook events"):has([data-archived]:has-text("Sign the webhook payload"):has-text("Archived")):has-text("retries three times"):has-text("docs"):has-text("billing"):has-text("3h")',
      withoutScrollbars: true,
      shoot: ["body"],
    },
  ],
};
