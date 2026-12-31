import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Command from "effect/ui/Command";
import * as Component from "effect/ui/Component";
import * as HtmlLocator from "effect/ui/html/testing/HtmlLocator";
import * as HtmlScene from "effect/ui/html/testing/HtmlScene";
import * as Locator from "effect/ui/testing/Locator";
import {
  AskPairing,
  CloseHosts,
  type HostRow,
  type HostsView,
  ReadAgain,
  RemoveHost,
  RenameHost,
  RestoreHost,
  ShowHost,
  StartOver,
} from "@usepico/ui-mobile/api";
import { HostsPage } from "@usepico/ui-mobile/hosts-page";

const button = (name: string) => HtmlLocator.role("button", { name });
const alert = HtmlLocator.role("alert");
const nameField = HtmlLocator.role("textbox", { name: "Host name" });

const harbor: HostRow = {
  hostId: "h1",
  name: "Harbor",
  hostName: "Harbor",
  paired: true,
  relays: ["wss://relay.example"],
};
const gpu: HostRow = {
  hostId: "h2",
  name: "Trainer",
  hostName: "gpu-box",
  paired: true,
  relays: ["wss://relay.example:8443"],
};
const lab: HostRow = {
  hostId: "h3",
  name: "lab",
  hostName: "lab",
  paired: false,
  relays: ["wss://relay.example"],
};

const ready = (
  hosts: ReadonlyArray<HostRow>,
  current: string | null = hosts[0]?.hostId ?? null,
  pending: string | null = null,
): HostsView => ({
  _tag: "Ready",
  hosts,
  current,
  pending: pending === null ? null : { name: pending },
});

const shows = (view: HostsView) =>
  HtmlScene.make(HostsPage, {}).pipe(Effect.map((scene) => scene.loaded("hosts", view)));

const noop = <C extends Parameters<typeof Command.asNoop>[0]>(command: C) =>
  Command.asNoop(command);

describe("the start screen of a phone with no host", () => {
  it.effect(
    "asks where pico runs, and opens the form with the camera or without it after a press",
    () =>
      Effect.gen(function* () {
        const scene = yield* shows(ready([]));
        scene
          .expect(Locator.text("Where does pico run?"))
          .toExist()
          .expect(Locator.text("pico pair", { exact: false }))
          .toExist()
          .expectExact()
          .click(button("Scan the code"))
          .expectExact(noop(AskPairing.make({ scan: true })))
          .resolve(AskPairing, Component.noop)
          .click(button("Enter it by hand"))
          .expectExact(noop(AskPairing.make({ scan: false })))
          .resolve(AskPairing, Component.noop);
        expect(scene).toBeDefined();
      }),
  );

  it.effect("shows the notice of a removal over it, with Undo", () =>
    Effect.gen(function* () {
      const scene = yield* shows(ready([], null, "lab"));
      scene
        .expect(Locator.text("Removed lab. Its sessions stay there."))
        .toExist()
        .click(button("Undo"))
        .expectExact(noop(RestoreHost.make()))
        .resolve(RestoreHost, Component.noop);
      expect(scene).toBeDefined();
    }),
  );
});

describe("the Hosts screen", () => {
  it.effect(
    "lists the hosts in the order it is given, marks the current one, and says why one cannot be used",
    () =>
      Effect.gen(function* () {
        const scene = yield* shows(ready([harbor, gpu, lab], "h2"));
        scene
          .expect(HtmlLocator.role("heading", { name: "Trainer Current" }))
          .toExist()
          .expect(HtmlLocator.role("heading", { name: "Harbor" }))
          .toExist()
          .expect(Locator.text("Relay relay.example:8443"))
          .toExist()
          .expect(Locator.text("Called gpu-box on its computer"))
          .toExist()
          .expect(Locator.text("Unpaired. pico no longer accepts this phone."))
          .toExist()
          .expect(button("Pair lab again"))
          .toExist();
        expect(scene).toBeDefined();
      }),
  );

  it.effect("switches, removes and adds by a press on the host or on the list", () =>
    Effect.gen(function* () {
      const scene = yield* shows(ready([harbor, gpu], "h1"));
      scene
        .click(button("Open Trainer"))
        .expectExact(noop(ShowHost.make({ hostId: "h2" })))
        .resolve(ShowHost, Component.noop)
        .click(button("Remove Harbor"))
        .expectExact(noop(RemoveHost.make({ hostId: "h1" })))
        .resolve(RemoveHost, Component.noop);
      expect(scene).toBeDefined();
    }),
  );

  it.effect("adds a host without the camera, and goes back to the current host on Done", () =>
    Effect.gen(function* () {
      const scene = yield* shows(ready([harbor], "h1"));
      scene
        .click(button("Add a host"))
        .expectExact(noop(AskPairing.make({ scan: false })))
        .resolve(AskPairing, Component.noop)
        .click(button("Done"))
        .expectExact(noop(CloseHosts.make()))
        .resolve(CloseHosts, Component.noop);
      expect(scene).toBeDefined();
    }),
  );

  it.effect("has no Done when no host is current, since there is nothing to go back to", () =>
    Effect.gen(function* () {
      const scene = yield* shows(ready([harbor], null));
      scene.expect(button("Done")).toBeAbsent();
      expect(scene).toBeDefined();
    }),
  );

  it.effect(
    "shows the notice of a removal over the list, and Undo asks the app to bring the host back",
    () =>
      Effect.gen(function* () {
        const scene = yield* shows(ready([harbor], "h1", "lab"));
        scene
          .expect(Locator.text("Removed lab. Its sessions stay there."))
          .toExist()
          .click(button("Undo"))
          .expectExact(noop(RestoreHost.make()))
          .resolve(RestoreHost, Component.noop)
          .loaded("hosts", ready([harbor], "h1"))
          .expect(Locator.text("Removed lab. Its sessions stay there."))
          .toBeAbsent();
        expect(scene).toBeDefined();
      }),
  );

  it.effect(
    "renames in place: it keeps the field open and says so when the name is taken, and an empty name is sent as it is",
    () =>
      Effect.gen(function* () {
        const scene = yield* shows(ready([harbor, gpu], "h1"));
        scene
          .click(button("Rename Trainer"))
          .expect(nameField)
          .toHaveValue("Trainer")
          .type(nameField, "Harbor")
          .submit(nameField)
          .expectExact(
            RenameHost.make({ hostId: "h2", name: "Harbor" }).pipe(
              Command.match({ onSuccess: () => Component.noop, onFailure: () => Component.noop }),
            ) as never,
          )
          .fail(RenameHost, { _tag: "Taken", name: "Harbor" })
          .expect(alert)
          .toHaveText("You already have a host named Harbor.")
          .expect(nameField)
          .toHaveValue("Harbor")
          .type(nameField, "")
          .expect(alert)
          .toBeAbsent()
          .submit(nameField)
          .resolve(RenameHost, Component.noop)
          .expect(nameField)
          .toBeAbsent();
        expect(scene).toBeDefined();
      }),
  );

  it.effect("cancels a rename without asking the app for anything", () =>
    Effect.gen(function* () {
      const scene = yield* shows(ready([harbor], "h1"));
      scene
        .click(button("Rename Harbor"))
        .type(nameField, "Other")
        .click(button("Cancel"))
        .expectExact()
        .expect(nameField)
        .toBeAbsent()
        .expect(HtmlLocator.role("heading", { name: "Harbor Current" }))
        .toExist();
      expect(scene).toBeDefined();
    }),
  );
});

describe("a list the phone could not read", () => {
  it.effect(
    "says so, reads again on a press, and starts over only after a second press that confirms",
    () =>
      Effect.gen(function* () {
        const scene = yield* shows({ _tag: "Unreadable", problem: "it is damaged" });
        scene
          .expect(alert)
          .toHaveText(/could not read its hosts.*it is damaged. Nothing was changed./u)
          .expect(button("Add a host"))
          .toBeAbsent()
          .click(button("Read it again"))
          .expectExact(noop(ReadAgain.make()))
          .resolve(ReadAgain, Component.noop)
          .click(button("Start over…"))
          .expectExact()
          .expect(Locator.text("This forgets every host on this phone.", { exact: false }))
          .toExist()
          .click(button("Keep it"))
          .expect(button("Start over with an empty list"))
          .toBeAbsent()
          .click(button("Start over…"))
          .click(button("Start over with an empty list"))
          .expectExact(noop(StartOver.make()))
          .resolve(StartOver, Component.noop);
        expect(scene).toBeDefined();
      }),
  );
});

describe("the app on a home that bun run mobile started", () => {
  it.effect("says that it stays with that home, and goes back on Close", () =>
    Effect.gen(function* () {
      const scene = yield* shows({ _tag: "Home" });
      scene
        .expect(Locator.text("bun run mobile started this app", { exact: false }))
        .toExist()
        .click(button("Close"))
        .expectExact(noop(CloseHosts.make()))
        .resolve(CloseHosts, Component.noop);
      expect(scene).toBeDefined();
    }),
  );
});
