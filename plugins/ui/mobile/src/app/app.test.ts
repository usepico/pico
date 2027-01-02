// @vitest-environment happy-dom
import { beforeEach, expect, it, vi } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { installNative } from "../../test/native.ts";
import { phoneDocument, settled } from "../../test/document.ts";

const hostId = "a".repeat(64);
const row = (id: string, name: string) => ({
  hostId: id,
  name,
  hostName: name,
  paired: true,
  relays: ["wss://relay.example"],
});
let state: Record<string, unknown> = {};
const native = installNative(
  {
    Hosts: ["list", "show", "sheet", "marks", "deviceName", "pendingLink", "addListener"],
  },
  (_plugin, method) => {
    if (method === "list") return state;
    if (method === "deviceName") return { name: "test phone" };
    return undefined;
  },
);
const { launchApp } = await import("@usepico/ui-mobile/app");
const { nativeApp } = await import("@usepico/ui-mobile/app-shell");

const ready = (bar: "none" | "shown" | "away", hosts = [row(hostId, "Harbor")]) => ({
  _tag: "Ready",
  current: hostId,
  pending: null,
  bar,
  sheet: false,
  form: false,
  hosts,
});

// happy-dom draws no pictures: an image loads when it is asked to, and the canvas answers with the colour scheme of the SVG it was
// given, in place of a PNG.
const drawn = new Map<string, Blob>();
let scheme = "";
class LoadedImage {
  onload: (() => void) | undefined;
  set src(url: string) {
    void drawn
      .get(url)
      ?.text()
      .then((svg) => {
        scheme = /color-scheme:(light|dark)/u.exec(svg)?.[1] ?? "none";
        this.onload?.();
      });
  }
}

beforeEach(() => {
  phoneDocument();
  vi.stubGlobal("Image", LoadedImage);
  URL.createObjectURL = (blob) => {
    const url = `blob:icon-${drawn.size}`;
    drawn.set(url, blob as Blob);
    return url;
  };
  URL.revokeObjectURL = () => {};
  HTMLCanvasElement.prototype.getContext = (() => ({ drawImage: () => {} })) as never;
  HTMLCanvasElement.prototype.toDataURL = () => `data:image/png;base64,${scheme.toUpperCase()}`;
  native.calls.length = 0;
});

it.effect(
  "draws the bar in its own element while the app's own page is only the bar, and tells the app each host's icon",
  () =>
    Effect.gen(function* () {
      state = ready("shown");
      launchApp(nativeApp);
      yield* settled(() => document.querySelector("#switcher .pico-hbar") !== null);
      expect(document.querySelector("#switcher .pico-hcurrent")?.getAttribute("aria-label")).toBe(
        "Host: Harbor. Connecting…",
      );
      expect(document.querySelector("#hosts")?.textContent).toBe("");
      yield* settled(() => native.calls.some(({ method }) => method === "marks"));
      const sent = native.calls.find(({ method }) => method === "marks")?.options as {
        marks: Array<{ hostId: string; light: string; dark: string }>;
      };
      expect(sent.marks[0]).toStrictEqual({ hostId, light: "LIGHT", dark: "DARK" });
    }),
);

it.effect("switches from the bar through the app, which tells the user when it cannot", () =>
  Effect.gen(function* () {
    state = ready("shown", [row(hostId, "Harbor"), row("b".repeat(64), "lab")]);
    launchApp(nativeApp);
    yield* settled(() => document.querySelector("#switcher .pico-hicon") !== null);
    document.querySelector<HTMLElement>("#switcher .pico-hicon")?.click();
    yield* settled(() => native.calls.some(({ method }) => method === "show"));
    expect(native.calls.find(({ method }) => method === "show")?.options).toStrictEqual({
      hostId: "b".repeat(64),
      tell: true,
    });
  }),
);

it.effect("draws each host's icon on the Hosts screen, and no bar", () =>
  Effect.gen(function* () {
    state = ready("none");
    launchApp(nativeApp);
    yield* settled(() => document.querySelector("#hosts .pico-host-name svg.host-mark") !== null);
    expect(document.querySelector("#switcher .pico-hbar")).toBeNull();
  }),
);

it.effect(
  "takes the bar out of reach while the app has it away, and keeps the closed sheet out of reach",
  () =>
    Effect.gen(function* () {
      state = ready("away");
      launchApp(nativeApp);
      yield* settled(() => document.querySelector("#switcher .pico-hbar") !== null);
      const bar = document.querySelector("#switcher .pico-hbar");
      expect(bar?.classList.contains("pico-away")).toBe(true);
      expect(bar?.hasAttribute("inert")).toBe(true);
      const sheet = document.querySelector("#switcher .pico-sheet-layer");
      expect(sheet?.hasAttribute("inert")).toBe(true);
      expect(sheet?.classList.contains("pico-open")).toBe(false);
    }),
);

it.effect("opens the sheet's layer when the app says the sheet is open", () =>
  Effect.gen(function* () {
    state = { ...ready("shown"), sheet: true };
    launchApp(nativeApp);
    yield* settled(() => document.querySelector("#switcher .pico-sheet-layer.pico-open") !== null);
    expect(document.querySelector("#switcher .pico-sheet-layer")?.hasAttribute("inert")).toBe(
      false,
    );
    expect(document.querySelector("#switcher .pico-hbar")?.hasAttribute("inert")).toBe(true);
  }),
);
