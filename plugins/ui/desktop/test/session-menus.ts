// What a person does and sees with the menus of the session tree in the desktop window, and what pico says of it.
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { connectWith } from "@usepico/server/protocol";
import { EndpointJson, readFile } from "@usepico/ui-page/testing";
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
    ).pipe(Effect.orDie);
    const client = yield* Effect.orDie(connectWith(transport, endpoint));
    const stream = yield* Effect.orDie(client.subscribe("pico/loop/states", {}));
    const first = yield* Effect.orDie(Stream.runHead(stream));
    const rows = yield* Schema.decodeUnknownEffect(State)(
      first._tag === "Some" ? first.value : [],
    ).pipe(Effect.orDie);
    return Object.fromEntries(rows.map((row) => [row.session, row]));
  }).pipe(Effect.scoped);

export const treeOf = ({ page }: Window) => page.getByRole("navigation", { name: "Sessions" });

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
