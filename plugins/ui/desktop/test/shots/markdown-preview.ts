import * as Effect from "effect/Effect";
import { saying } from "../pico.ts";
import type { PluginShots } from "./define.ts";

const session = "01KDVDNA006WS0A7AS7VS1T8M1";

export const markdownPreview: PluginShots = {
  plugin: "markdown-preview",
  prepare: (scene) =>
    Effect.gen(function* () {
      yield* scene.file(
        "docs/release.md",
        "# Release notes\n\n- Invoices round to the cent.\n- Webhooks retry three times.\n\n| Service | Database |\n|---|---|\n| billing | Postgres |\n",
      );
      yield* scene.chat(
        session,
        saying("Notes are in [release.md](~/markdown-preview/demo/docs/release.md)."),
      );
    }),
  shots: [
    {
      name: "page",
      session,
      act: async (page) => {
        await page.getByRole("link", { name: "release.md" }).click();
      },
      wait: "table",
      shoot: ['nav[aria-label="Path"]', "table"],
    },
  ],
};
