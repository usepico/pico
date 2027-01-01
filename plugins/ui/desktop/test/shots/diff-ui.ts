import * as Effect from "effect/Effect";
import { saying } from "../pico.ts";
import type { PluginShots } from "./define.ts";

const session = "01KDVDNA006WS0A7AS7VS1T7N1";
const diff = '[role="region"][aria-label="Diff of src/refund.ts"]';

// Deep enough that the folders of the demo workspace, whose names change between runs, fall under the
// breadcrumb's "…" whatever width the trail gets.
const where = "src/billing/payments/refunds/refund.patch";
const name = 'h2[title="refund.patch"]';
const shownBy = '[role="radiogroup"][aria-label="Shown by"]';

const patch = `diff --git a/src/refund.ts b/src/refund.ts
index 1111111..2222222 100644
--- a/src/refund.ts
+++ b/src/refund.ts
@@ -1,5 +1,6 @@
 export const currency = "USD";
 
 export const invoice = (cents: number) => cents;
-export const refund = (cents: number) => cents;
+export const refund = (cents: number) => -cents;
+export const receipt = (cents: number) => cents;
`;

export const diffUi: PluginShots = {
  plugin: "diff-ui",
  prepare: (scene) =>
    Effect.gen(function* () {
      yield* scene.file(where, patch);
      yield* scene.chat(session, saying(`Here is the change: [refund.patch](${where})`));
    }),
  shots: [
    {
      name: "patch",
      session,
      act: (page) => page.getByRole("link", { name: "refund.patch", exact: true }).click(),
      wait: diff,
      shoot: [name, shownBy, diff],
      margin: 8,
    },
  ],
};
