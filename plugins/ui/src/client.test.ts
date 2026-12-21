import { expect, it } from "@effect/vitest";
import * as Client from "@usepico/ui/client";

it("gives a plugin's front-end code Daemon and Layout as its values, beside the types DaemonFailed and UiModule", () => {
  expect(Object.keys(Client).toSorted()).toStrictEqual(["Daemon", "Layout"]);
  expect(Client.Daemon.key).toBe("pico/ui/Daemon");
  expect(Client.Layout.key).toBe("pico/ui/Layout");
});
