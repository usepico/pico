import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Command from "effect/ui/Command";
import * as Component from "effect/ui/Component";
import * as HtmlLocator from "effect/ui/html/testing/HtmlLocator";
import * as HtmlScene from "effect/ui/html/testing/HtmlScene";
import {
  AskPairing,
  type HostRow,
  type HostsView,
  OpenHostsScreen,
  SetSheet,
  SwitchHost,
} from "@usepico/ui-mobile/api";
import { BarPage, placing, Release } from "@usepico/ui-mobile/bar-page";
import { Message } from "@usepico/ui-mobile/sheet";

const attempted = (command: Parameters<typeof Command.match>[0]) =>
  command.pipe(
    Command.match({ onSuccess: () => Component.noop, onFailure: () => Component.noop }),
  ) as never;

// A host that answers and runs nothing says so in the name of its button, as VoiceOver reads it.
const button = (name: string) =>
  HtmlLocator.role("button", {
    name: /^(Add a host|Manage|\d+ more hosts)$/u.test(name) ? name : `${name}. Nothing running`,
  });

// A host id is 64 hex digits.
const id = (at: number) => at.toString(16).repeat(64);

const hostNamed = (name: string, at: number): HostRow => ({
  hostId: id(at),
  name,
  hostName: name,
  paired: true,
  relays: ["wss://relay.example"],
});
const names = ["Harbor", "gpu-box", "lab", "studio", "atlas", "nest", "cove", "dock", "reef"];
const hosts = (count: number) => names.slice(0, count).map(hostNamed);

const ready = (
  list: ReadonlyArray<HostRow>,
  current = list[0]?.hostId ?? null,
  sheet = false,
  bar: "shown" | "away" = "shown",
): HostsView => ({
  _tag: "Ready",
  hosts: list,
  current,
  pending: null,
  bar,
  sheet,
  form: false,
});

const shows = (view: HostsView) =>
  HtmlScene.make(BarPage, {}).pipe(
    Effect.map((scene) =>
      scene.loaded("hosts", view).loaded("counts", {
        now: 0,
        clock: { locale: "en-US", hour12: false, timeZone: "UTC" },
        lines: Object.fromEntries(
          (view._tag === "Ready" ? view.hosts : []).map((host) => [
            host.hostId,
            { _tag: "Connected", attention: { running: 0, waiting: [] } } as const,
          ]),
        ),
      }),
    ),
  );

const shownBy = (count: number, current: number) => {
  const list = hosts(count);
  const { now, shown, hidden } = placing(list, id(current));
  return {
    now: now?.name,
    shown: shown.map((host) => host.name),
    hidden: hidden.map((host) => host.name),
  };
};

describe("the hosts the bar shows", () => {
  it("shows every host up to five, the current one by name and the others by icon in the list's order", () => {
    expect(shownBy(1, 0)).toEqual({ now: "Harbor", shown: [], hidden: [] });
    expect(shownBy(3, 0)).toEqual({ now: "Harbor", shown: ["gpu-box", "lab"], hidden: [] });
    expect(shownBy(3, 2)).toEqual({ now: "lab", shown: ["Harbor", "gpu-box"], hidden: [] });
    expect(shownBy(5, 0)).toEqual({
      now: "Harbor",
      shown: ["gpu-box", "lab", "studio", "atlas"],
      hidden: [],
    });
  });

  it("shows the current one, the first three others and the count of the rest from six hosts on", () => {
    expect(shownBy(6, 0)).toEqual({
      now: "Harbor",
      shown: ["gpu-box", "lab", "studio"],
      hidden: ["atlas", "nest"],
    });
    expect(shownBy(6, 4)).toEqual({
      now: "atlas",
      shown: ["Harbor", "gpu-box", "lab"],
      hidden: ["studio", "nest"],
    });
    expect(shownBy(9, 0).hidden).toHaveLength(5);
  });
});

describe("the bar", () => {
  it.effect(
    "is out of reach while the app has it away, and in reach again when it comes back",
    () =>
      Effect.gen(function* () {
        const scene = yield* shows(ready(hosts(3), id(0), false, "away"));
        scene
          .expect(button("Host: Harbor"))
          .toBeAbsent()
          .loaded("hosts", ready(hosts(3), id(0), false, "shown"))
          .expect(button("Host: Harbor"))
          .toExist();
        expect(scene).toBeDefined();
      }),
  );

  it.effect("names the current host and gives each other host a button with its name", () =>
    Effect.gen(function* () {
      const scene = yield* shows(ready(hosts(3)));
      scene
        .expect(button("Host: Harbor"))
        .toExist()
        .expect(button("gpu-box"))
        .toExist()
        .expect(button("lab"))
        .toExist()
        .expect(HtmlLocator.role("button", { name: "2 more hosts" }))
        .toBeAbsent();
      expect(scene).toBeDefined();
    }),
  );

  it.effect(
    "counts the hosts it does not show from the sixth on, and opens the sheet on that count",
    () =>
      Effect.gen(function* () {
        const scene = yield* shows(ready(hosts(6)));
        scene
          .expect(button("studio"))
          .toExist()
          .expect(button("atlas"))
          .toBeAbsent()
          .expect(button("2 more hosts"))
          .toHaveText("+2")
          .click(button("2 more hosts"))
          .resolve(SetSheet, Component.noop)
          .loaded("hosts", ready(hosts(6), id(0), true))
          .expect(HtmlLocator.role("dialog", { name: "Hosts" }))
          .toExist();
        expect(scene).toBeDefined();
      }),
  );

  it.effect(
    "switches on a press on another host's icon, and shows nothing while the page is a screen",
    () =>
      Effect.gen(function* () {
        const scene = yield* shows(ready(hosts(3)));
        scene.click(button("lab")).resolve(SwitchHost, Component.noop);
        const screen = yield* shows({ ...ready(hosts(3)), bar: "none" } as HostsView);
        screen.expect(button("Host: Harbor")).toBeAbsent();
        expect(scene).toBeDefined();
      }),
  );
});

describe("the sheet", () => {
  it.effect(
    "lists every host in the list's order with the current one marked, and has Add a host and Manage",
    () =>
      Effect.gen(function* () {
        const scene = yield* shows(ready(hosts(6), id(2)));
        scene
          .click(button("Host: lab"))
          .resolve(SetSheet, Component.noop)
          .loaded("hosts", ready(hosts(6), id(2), true))
          .expect(HtmlLocator.role("dialog", { name: "Hosts" }))
          .toExist()
          .expect(HtmlLocator.role("heading", { name: "Hosts" }))
          .toExist()
          .expect(HtmlLocator.role("listitem"))
          .toHaveCount(6)
          .expect(button("nest"))
          .toExist()
          .expect(button("lab"))
          .toHaveAttribute("aria-current", "true")
          .expect(button("Add a host"))
          .toExist()
          .expect(button("Manage"))
          .toExist();
        expect(scene).toBeDefined();
      }),
  );

  it.effect("goes to the Hosts screen on Manage, and to its form on Add a host", () =>
    Effect.gen(function* () {
      const manage = yield* shows(ready(hosts(2), id(0), true));
      manage
        .click(button("Manage"))
        .expectExact(attempted(OpenHostsScreen.make({ form: false })))
        .resolve(OpenHostsScreen, Component.noop);
      const add = yield* shows(ready(hosts(2), id(0), true));
      add
        .click(button("Add a host"))
        .expectExact(attempted(OpenHostsScreen.make({ form: true })))
        .resolve(OpenHostsScreen, Component.noop)
        .resolve(AskPairing, Component.noop);
      expect(manage).toBeDefined();
    }),
  );

  it.effect("switches to the host that is pressed, and closes when the app says it is closed", () =>
    Effect.gen(function* () {
      const scene = yield* shows(ready(hosts(3), id(0), true));
      scene
        .click(button("lab"))
        .resolve(Release, Message.Untouched({ touch: 1 }))
        .resolve(SwitchHost, Component.noop)
        .loaded("hosts", ready(hosts(3), id(2), false))
        .expect(HtmlLocator.role("dialog", { name: "Hosts" }))
        .toBeAbsent();
      expect(scene).toBeDefined();
    }),
  );
});
