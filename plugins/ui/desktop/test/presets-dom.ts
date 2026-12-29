// What the layout tests read of the blank page and the layouts a Space can start from, in a happy-dom document.
import * as Effect from "effect/Effect";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import * as Stream from "effect/Stream";
import type { Plugin, ReadyPreset } from "@usepico/ui-page/front-end";
import { aPreset, layoutKey, offering } from "./spaces.ts";

// Lets what is waiting run, as no timer runs in a test.
export const idle = Effect.yieldNow.pipe(Effect.repeat({ times: 300 }));

export const click = (container: HTMLElement, selector: string) =>
  container.querySelector<HTMLElement>(selector)?.click();

export const blankPage = (container: HTMLElement) =>
  container.querySelector<HTMLElement>(".pico-space-dock:not([hidden]) .pico-blank");

export const presetButtons = (container: HTMLElement) => [
  ...container.querySelectorAll<HTMLElement>(".pico-space-dock:not([hidden]) .pico-preset"),
];

export const named = (container: HTMLElement, label: string) =>
  presetButtons(container).find((button) => button.textContent?.startsWith(label));

export const sidebarName = (container: HTMLElement) =>
  container.querySelector(
    ".pico-space-dock:not([hidden]) .pico-sidebar:not([hidden]) .pico-sidebar-name",
  )?.textContent ?? null;

export const blanksOf = (json: string | undefined) =>
  (JSON.parse(json ?? "{}") as { spaces: Array<{ blank: boolean }> }).spaces.map(
    ({ blank }) => blank,
  );

export const savedLayout = Effect.flatMap(KeyValueStore.KeyValueStore, (store) =>
  store.get(layoutKey),
);

export const withChat = aPreset("chat", {
  label: "Chat",
  note: "Sessions and a new chat",
  sidebar: { feature: "acme/todo/list", props: {} },
  tabs: Effect.succeed({ main: [{ feature: "acme/greet/hello", props: {} }] }),
});

export const sideBeside = aPreset("beside", {
  label: "Beside",
  panels: { row: [{ panel: "main" }, { panel: "side", share: 0.3, min: 320, max: 480 }] },
  tabs: Effect.succeed({ side: [{ feature: "acme/todo/list", props: {} }] }),
});

export const listing = (presets: ReadonlyArray<ReadyPreset>) => (plugins: ReadonlyArray<Plugin>) =>
  Stream.make(offering(presets, [], plugins));
