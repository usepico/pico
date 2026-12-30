// What a person does and sees with the menus of the session tree in the desktop window, and what pico says of it.
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { connectWith } from "@usepico/server/protocol";
import { EndpointJson, readFile } from "@usepico/ui-page/testing";
import type { Locator } from "playwright";
import type { Window } from "./electron.ts";
import { promise } from "./layout-window.ts";
import { transport } from "./plugins.ts";

const State = Schema.Array(
  Schema.Struct({ session: Schema.String, running: Schema.Boolean, archived: Schema.Boolean }),
);

// The sessions' state as pico/loop/states gives it now, keyed by session.
export const statesOf = (home: string) =>
  Effect.gen(function* () {
    const endpoint = yield* Effect.flatMap(
      readFile(`${home}/data/@usepico/server/server.json`),
      Schema.decodeUnknownEffect(EndpointJson),
    );
    const client = yield* connectWith(transport, endpoint);
    const stream = yield* client.subscribe("pico/loop/states", {});
    const first = yield* Stream.runHead(stream);
    const rows = yield* Schema.decodeUnknownEffect(State)(first._tag === "Some" ? first.value : []);
    return Object.fromEntries(rows.map((row) => [row.session, row]));
  }).pipe(Effect.scoped, Effect.orDie);

export const treeOf = ({ page }: Window) => page.getByRole("navigation", { name: "Sessions" });

// Moves the pointer to a point that is in the window and outside the element, wherever the window put it.
export const pointerAway = ({ page }: Window, element: Locator) =>
  promise(async () => {
    const box = await element.boundingBox();
    const size = await page.evaluate(() => ({ width: innerWidth, height: innerHeight }));
    if (box === null) throw new Error("no element");
    const right = box.x + box.width + 20;
    const below = box.y + box.height + 20;
    if (right < size.width) await page.mouse.move(right, size.height / 2);
    else if (below < size.height) await page.mouse.move(box.x + box.width / 2, below);
    else await page.mouse.move(Math.max(1, box.x - 10), Math.max(1, box.y - 10));
  });

export const menuItems = ({ page }: Window) =>
  promise(() => page.getByRole("menuitem").allInnerTexts());

// Off CI the clipboard is that of the person at this computer, so the window writes to a stand-in.
export const standInForClipboard = ({ page }: Window) =>
  promise(() =>
    page.evaluate(() => {
      navigator.clipboard.writeText = (text) => {
        Object.assign(globalThis, { copied: text });
        return Promise.resolve();
      };
    }),
  );

export const copiedIn = ({ page }: Window) =>
  promise(() =>
    page.evaluate(() => (globalThis as unknown as { readonly copied?: string }).copied),
  );

export const noticeOf = (window: Window) =>
  promise(() => treeOf(window).locator("[role=status], [role=alert]").innerText());
