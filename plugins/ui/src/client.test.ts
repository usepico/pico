import { expect, it } from "@effect/vitest";
import * as Schema from "effect/Schema";
import * as Feature from "effect/ui/Feature";
import * as Client from "@usepico/ui/client";

it("gives a plugin's front-end code Arrivals, Daemon, Drafts with what they hold, Entries with its states, FirstOpen, FolderDialog, Layout, Links, Tabs, isBlank, isMod, isSending, Icons, icon, Theme, UiHook, UiPlugin and draftTitle as its values, beside the type DaemonFailed, and the window's services by the keys the window provides them under", () => {
  expect(Object.keys(Client).toSorted()).toStrictEqual([
    "Arrivals",
    "Daemon",
    "Draft",
    "DraftImageId",
    "DraftMessageState",
    "Drafts",
    "Entries",
    "EntriesFailed",
    "EntriesLoading",
    "FirstOpen",
    "FolderDialog",
    "Icons",
    "Layout",
    "Links",
    "Tabs",
    "Theme",
    "UiHook",
    "UiPlugin",
    "Where",
    "atHead",
    "draftTitle",
    "headOf",
    "icon",
    "isBlank",
    "isMod",
    "isSending",
  ]);
  expect(Client.Daemon.key).toBe("pico/ui/Daemon");
  expect(Client.Drafts.key).toBe("pico/ui/Drafts");
  expect(Client.Entries.key).toBe("pico/ui/Entries");
  expect(Client.FolderDialog.key).toBe("pico/ui/FolderDialog");
  expect(Client.Layout.key).toBe("pico/ui/Layout");
  expect(Client.Tabs.key).toBe("pico/ui/Tabs");
  expect(Client.UiPlugin.Loaded.key).toBe("pico/ui/Loaded");
});

it("issues Layout.open with the props in their encoded form, so a tab whose plugin is away keeps props its plugin can read", () => {
  class Counter extends Feature.Service<Counter>()("acme/count/item", {
    props: Schema.Struct({ id: Schema.FiniteFromString }),
  }) {}
  expect(Client.Layout.open(Counter, { id: 7 }, { where: "beside" }).args).toStrictEqual({
    feature: "acme/count/item",
    props: { id: "7" },
    where: "beside",
  });
});

it("issues Layout.open with the place inside the tab that the caller names, and leaves at out when none is given", () => {
  class Counter extends Feature.Service<Counter>()("acme/count/item", {
    props: Schema.Struct({ id: Schema.FiniteFromString }),
  }) {}
  expect(
    Client.Layout.open(Counter, { id: 7 }, { where: "reveal", at: { row: 3 } }).args,
  ).toStrictEqual({
    feature: "acme/count/item",
    props: { id: "7" },
    where: "reveal",
    at: { row: 3 },
  });
});

it("issues Layout.open from the open tab a command started from, and leaves from out when none is given", () => {
  class Counter extends Feature.Service<Counter>()("acme/count/item", {
    props: Schema.Struct({ id: Schema.FiniteFromString }),
  }) {}
  const from = { feature: "acme/count/list", props: {} };
  expect(Client.Layout.open(Counter, { id: 7 }, { where: "beside", from }).args).toStrictEqual({
    feature: "acme/count/item",
    props: { id: "7" },
    where: "beside",
    from,
  });
  expect(Client.Layout.open(Counter, { id: 7 }).args).toStrictEqual({
    feature: "acme/count/item",
    props: { id: "7" },
    where: "tab",
  });
});
