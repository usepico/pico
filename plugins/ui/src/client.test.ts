import { expect, it } from "@effect/vitest";
import * as Client from "@usepico/ui/client";

it("gives a plugin's front-end code Daemon as its one value, beside the types DaemonFailed and UiModule", () => {
  expect(Object.keys(Client)).toStrictEqual(["Daemon"]);
  expect(Client.Daemon.key).toBe("pico/ui/Daemon");
});
