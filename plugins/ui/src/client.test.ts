import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Feature from "effect/ui/Feature";
import * as Client from "@usepico/ui/client";

it("gives a plugin's front-end code Arrivals, arrivingAttribute, Copies, Daemon, Drafts with what they hold, DraftWorkspace, noWorkspace, Entries with its states, FirstOpen, FolderDialog, Layout, Links, NewTab, NewTabRequests, OpenFile, OpenLink, PanelId, TabPlace, Tabs, isBlank, isEmpty, isMod, isSending, openEdit, closeEdit, changeEdit, editAt, imagesOfDraft, Lines, View, pagerOf, tailSeq, Icons, icon, Theme, UiHook, UiPlugin and draftTitle as its values, beside the type DaemonFailed, and the window's services by the keys the window provides them under", () => {
  expect(Object.keys(Client).toSorted()).toStrictEqual([
    "Arrivals",
    "Copies",
    "Daemon",
    "Draft",
    "DraftImageId",
    "DraftMessageState",
    "DraftWorkspace",
    "Drafts",
    "Entries",
    "EntriesFailed",
    "EntriesLoading",
    "FirstOpen",
    "FolderDialog",
    "FrameReport",
    "Icons",
    "Layout",
    "Lines",
    "Links",
    "NewTab",
    "NewTabRequests",
    "OpenFile",
    "OpenLink",
    "PanelId",
    "TabPlace",
    "Tabs",
    "Theme",
    "UiHook",
    "UiPlugin",
    "View",
    "WatchShown",
    "Where",
    "arrivingAttribute",
    "atHead",
    "changeEdit",
    "closeEdit",
    "draftTitle",
    "editAt",
    "frameFile",
    "headOf",
    "icon",
    "imagesOfDraft",
    "isBlank",
    "isEmpty",
    "isMod",
    "isSending",
    "lineAtom",
    "noWorkspace",
    "openEdit",
    "pagerOf",
    "readingLines",
    "shownLines",
    "steady",
    "tailSeq",
  ]);
  expect(Client.Arrivals.key).toBe("pico/ui/Arrivals");
  expect(Client.Copies.key).toBe("pico/ui/Copies");
  expect(Client.Daemon.key).toBe("pico/ui/Daemon");
  expect(Client.Drafts.key).toBe("pico/ui/Drafts");
  expect(Client.Entries.key).toBe("pico/ui/Entries");
  expect(Client.FolderDialog.key).toBe("pico/ui/FolderDialog");
  expect(Client.OpenFile.key).toBe("pico/ui/OpenFile");
  expect(Client.NewTabRequests.key).toBe("pico/ui/NewTabRequests");
  expect(Client.Layout.key).toBe("pico/ui/Layout");
  expect(Client.Tabs.key).toBe("pico/ui/Tabs");
  expect(Client.TabPlace.key).toBe("pico/ui/TabPlace");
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

it("issues Layout.open into the Panel the caller names, and leaves into out when none is given", () => {
  class Counter extends Feature.Service<Counter>()("acme/count/item", {
    props: Schema.Struct({ id: Schema.FiniteFromString }),
  }) {}
  const into = Client.PanelId.make("space-2/3");
  expect(Client.Layout.open(Counter, { id: 7 }, { where: "reveal", into }).args).toStrictEqual({
    feature: "acme/count/item",
    props: { id: "7" },
    where: "reveal",
    into: "space-2/3",
  });
  expect(Client.Layout.open(Counter, { id: 7 }).args).not.toHaveProperty("into");
});

it("gives a tab no place to arrive at where the window gives none", () => {
  expect(Effect.runSync(Stream.runCollect(Stream.unwrap(Client.Arrivals)))).toStrictEqual([]);
});
