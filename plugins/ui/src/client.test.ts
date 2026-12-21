import { expect, it } from "@effect/vitest";
import * as Schema from "effect/Schema";
import * as Feature from "effect/ui/Feature";
import * as Client from "@usepico/ui/client";

it("gives a plugin's front-end code Daemon and Layout as its values, beside the types DaemonFailed and UiModule", () => {
  expect(Object.keys(Client).toSorted()).toStrictEqual(["Daemon", "Layout"]);
  expect(Client.Daemon.key).toBe("pico/ui/Daemon");
  expect(Client.Layout.key).toBe("pico/ui/Layout");
});

it("issues Layout.open with the props in their encoded form, so a tab whose plugin is away keeps props its plugin can read", () => {
  class Counter extends Feature.Service<Counter>()("acme/count/item", {
    props: Schema.Struct({ id: Schema.NumberFromString }),
  }) {}
  expect(Client.Layout.open(Counter, { id: 7 }, { where: "beside" }).args).toStrictEqual({
    feature: "acme/count/item",
    props: { id: "7" },
    where: "beside",
  });
});
