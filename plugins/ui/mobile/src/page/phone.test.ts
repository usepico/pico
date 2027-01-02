// @vitest-environment happy-dom
import { beforeEach, expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import * as Component from "effect/ui/Component";
import * as Feature from "effect/ui/Feature";
import * as Mount from "effect/ui/Mount";
import * as BrowserHost from "effect/ui/html/BrowserHost";
import * as Dialog from "effect/ui/kit/Dialog";
import * as UiSchema from "effect/ui/UiSchema";
import * as Html from "effect/ui/html/Html";
import * as Query from "effect/ui/Query";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Icons, TabPlace, Tabs, Theme, UiPlugin } from "@usepico/ui/client";
import type { ImportEntry } from "@usepico/ui-page/front-end";
import { launchPhone } from "@usepico/ui-mobile/phone";
import { deviceDbAt } from "@usepico/ui-page/testing";
import { phoneDocument, settled, textOf } from "../../test/document.ts";
import { phoneShell } from "../../test/shell.ts";

const json = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));

beforeEach(() => {
  phoneDocument();
  // happy-dom has no popover, which the dialog kit shows its portal with.
  HTMLElement.prototype.showPopover = () => {};
  HTMLElement.prototype.hidePopover = () => {};
  // The stand-in for CSS in phoneDocument has no escape, which the dialog kit calls.
  Object.assign(CSS, { escape: (text: string) => text });
});

type Phone = Effect.Success<ReturnType<typeof phoneShell>>;

const content = {
  id: "aaaaaaaaaaaa",
  plugins: [{ package: "@acme/listing", entry: "listing.js", id: "l" }],
};

const launch = ({ shell }: Phone, importEntry: ImportEntry = () => Effect.fail("no module")) =>
  launchPhone({ shell, content, importEntry, store: deviceDbAt() });

const pairingPage = () => document.querySelector("dialog[open]")?.textContent ?? "";

it.effect(
  "shows the bar, why there is no pico, and the session list's page when it runs on a home file, and asks the app for its own page to pair",
  () =>
    Effect.gen(function* () {
      const phone = yield* phoneShell(Effect.succeed("{"));
      launch(phone);
      yield* settled(() => textOf("status") !== "" && textOf("pages") !== "");
      expect(document.querySelector("#bar h1")?.textContent).toBe("Sessions");
      expect(textOf("status")).toMatch(/^Disconnectedthe home file is damaged: /u);
      expect(textOf("pages")).toBe("no plugin provides pico/workspaces-ui/tree");
      expect(pairingPage()).toBe("");
      document.querySelector<HTMLElement>("#bar .pico-bar-text")?.click();
      expect(yield* phone.askedInstalled).toBe(true);
      expect(pairingPage()).toBe("");
    }),
);

it.effect(
  "asks the app for its own page when the app says that a link is about to replace it, once what it keeps is written",
  () =>
    Effect.gen(function* () {
      const phone = yield* phoneShell(Effect.succeed("{"));
      launch(phone);
      yield* settled(() => textOf("pages") !== "");
      yield* phone.leave;
      expect(yield* phone.askedInstalled).toBe(false);
    }),
);

// A session list that shows the names of the pages the window tells it of.
class SessionList extends Feature.Service<SessionList>()("pico/workspaces-ui/tree", {
  props: Schema.Struct({}),
}) {}
class Pages extends Query.StreamService<Pages>()("test/Pages", {
  success: Schema.Array(Schema.String),
}) {}
const SessionListView = Html.component({
  name: "SessionList",
  props: SessionList.props,
  model: Schema.Struct({}),
  message: Schema.Never,
  queries: { pages: { query: Pages, args: () => ({}) } },
}).make({
  init: () => ({}),
  update: ($) => $.model,
  view: (h) => h.p(`Pages: ${AsyncResult.getOrElse(h.queries.pages, () => []).join(", ")}`),
});
const listingFeatures = SessionList.toLayer(SessionListView).pipe(
  Layer.provide(
    Pages.toLayer(
      Tabs.useSync(
        (tabs) => () => Stream.map(tabs.all, ({ near }) => near.map(({ feature }) => feature)),
      ),
    ),
  ),
);
const listing = UiPlugin.define(UiPlugin.api("pico/workspaces-ui", { features: [SessionList] }), {
  features: listingFeatures,
});
const changing = UiPlugin.define(UiPlugin.api("pico/workspaces-ui", { features: [SessionList] }), {
  features: listingFeatures,
  hooks: [
    Icons.on("filter", (icons) => ({ ...icons, plus: { paint: "stroke", paths: ["M12 3v18"] } })),
  ],
});

class Conversation extends Feature.Service<Conversation>()("pico/conversation-ui/conversation", {
  props: Schema.Struct({ session: Schema.String }),
}) {}
const ConversationView = Html.component({
  name: "Conversation",
  props: Conversation.props,
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: ($) => $.model,
  view: (h) => h.p(`Conversation ${h.props.session}`),
});
const conversing = UiPlugin.define(
  UiPlugin.api("pico/conversation-ui", { features: [Conversation] }),
  { features: Conversation.toLayer(ConversationView) },
);

it.effect(
  "opens a session that the app asks for as a page of the conversation at once, while pico is not connected to say whether it exists",
  () =>
    Effect.gen(function* () {
      const database = yield* Layer.build(deviceDbAt());
      const store = Context.get(database, KeyValueStore.KeyValueStore);
      yield* store.set(
        "/pico/ui/started",
        json({
          page: "aaaaaaaaaaaa",
          plugins: [
            { package: "@acme/listing", name: "pico/workspaces-ui", status: { _tag: "On" } },
            { package: "@acme/conversing", name: "pico/conversation-ui", status: { _tag: "On" } },
          ],
        }),
      );
      const { shell, open } = yield* phoneShell(Effect.succeed("{"));
      launchPhone({
        shell,
        content: {
          id: "aaaaaaaaaaaa",
          plugins: [
            { package: "@acme/listing", entry: "listing.js", id: "l" },
            { package: "@acme/conversing", entry: "conversing.js", id: "c" },
          ],
        },
        importEntry: (entry) =>
          Effect.succeed({ default: entry.includes("conversing") ? conversing : listing }),
        store: Layer.succeedContext(database),
      });
      yield* settled(() => textOf("pages").startsWith("Pages: pico"));
      yield* open("01KDVDNA006WS0A7AS7VS1T4T1");
      yield* settled(() => textOf("pages").includes("Conversation 01KDVDNA006WS0A7AS7VS1T4T1"));
    }).pipe(Effect.scoped),
);

it.effect("asks the app for its own page when the phone has no pico to show", () =>
  Effect.gen(function* () {
    const phone = yield* phoneShell();
    launch(phone);
    expect(yield* phone.askedInstalled).toBe(true);
  }),
);

it.effect("tells the plugins it runs which pages it has", () =>
  Effect.gen(function* () {
    const database = yield* Layer.build(deviceDbAt());
    const store = Context.get(database, KeyValueStore.KeyValueStore);
    // What pico last answered, which the page keeps for a start while pico is stopped.
    yield* store.set(
      "/pico/ui/started",
      json({
        page: "aaaaaaaaaaaa",
        plugins: [{ package: "@acme/listing", name: "pico/workspaces-ui", status: { _tag: "On" } }],
      }),
    );
    const { shell } = yield* phoneShell(Effect.succeed("{"));
    launchPhone({
      shell,
      content,
      importEntry: () => Effect.succeed({ default: listing }),
      store: Layer.succeedContext(database),
    });
    yield* settled(() => textOf("pages").startsWith("Pages: pico"));
    expect(textOf("pages")).toBe("Pages: pico/workspaces-ui/tree");
  }).pipe(Effect.scoped),
);

// A session list that keeps the place of its tab as soon as it is drawn.
const KeepsPlace = Mount.make("test/KeepsPlace", { args: {} }, () =>
  Effect.gen(function* () {
    const place = yield* TabPlace;
    yield* place.keep({ top: 7 });
    return Component.noop;
  }).pipe(Effect.scoped),
);
const KeepingView = Html.component({
  name: "KeepingList",
  props: SessionList.props,
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: ($) => $.model,
  view: (h) => h.p.onMount(KeepsPlace({})).children("keeping"),
});
const keeping = UiPlugin.define(UiPlugin.api("pico/workspaces-ui", { features: [SessionList] }), {
  features: SessionList.toLayer(KeepingView),
});

it.effect(
  "writes the places of its pages before it answers that the app may put the page out of sight",
  () =>
    Effect.gen(function* () {
      const database = yield* Layer.build(deviceDbAt());
      const store = Context.get(database, KeyValueStore.KeyValueStore);
      yield* store.set(
        "/pico/ui/started",
        json({
          page: "aaaaaaaaaaaa",
          plugins: [
            { package: "@acme/listing", name: "pico/workspaces-ui", status: { _tag: "On" } },
          ],
        }),
      );
      const phone = yield* phoneShell(Effect.succeed("{"));
      launchPhone({
        shell: phone.shell,
        content,
        importEntry: () => Effect.succeed({ default: keeping }),
        store: Layer.succeedContext(database),
      });
      yield* settled(() => textOf("pages") === "keeping");
      yield* phone.leave;
      expect(yield* phone.askedInstalled).toBe(false);
      const rows = yield* Context.get(database, SqlClient.SqlClient)<{ readonly tab: string }>`
        SELECT tab FROM device_tab_places`;
      expect(rows.map((row) => row.tab)).toStrictEqual(["home"]);
    }).pipe(Effect.scoped),
);

it.effect("draws the icons of the plugins that change them", () =>
  Effect.gen(function* () {
    const database = yield* Layer.build(deviceDbAt());
    const store = Context.get(database, KeyValueStore.KeyValueStore);
    yield* store.set(
      "/pico/ui/started",
      json({
        page: "aaaaaaaaaaaa",
        plugins: [{ package: "@acme/listing", name: "pico/workspaces-ui", status: { _tag: "On" } }],
      }),
    );
    const { shell } = yield* phoneShell(Effect.succeed("{"));
    launchPhone({
      shell,
      content,
      importEntry: () => Effect.succeed({ default: changing }),
      store: Layer.succeedContext(database),
    });
    const plus = () =>
      document.getElementById("pico-icon-plus")?.querySelector("path")?.getAttribute("d");
    expect(plus()).toBe("M5 12h14");
    yield* settled(() => plus() === "M12 3v18");
    expect(plus()).toBe("M12 3v18");
    expect(document.querySelectorAll("#pico-icons").length).toBe(1);
  }).pipe(Effect.scoped),
);

const waiting = UiPlugin.define(UiPlugin.api("pico/workspaces-ui", { features: [SessionList] }), {
  features: listingFeatures,
  hooks: Stream.never,
});

it.effect(
  "starts on the colors it showed last for the pico it is for, and keeps them while a plugin's handlers are still to come",
  () =>
    Effect.gen(function* () {
      yield* Effect.yieldNow.pipe(Effect.repeat({ times: 300 }));
      const database = yield* Layer.build(deviceDbAt());
      const store = Context.get(database, KeyValueStore.KeyValueStore);
      yield* store.set(
        "/pico/ui/started",
        json({
          page: "aaaaaaaaaaaa",
          plugins: [
            { package: "@acme/listing", name: "pico/workspaces-ui", status: { _tag: "On" } },
          ],
        }),
      );
      localStorage.setItem(
        "pico/ui/theme:/",
        json({ ...Theme.defaults, background: { light: "#fdf6e3", dark: "#002b36" } }),
      );
      const { shell } = yield* phoneShell(Effect.succeed("{"));
      launchPhone({
        shell,
        content,
        importEntry: () => Effect.succeed({ default: waiting }),
        store: Layer.succeedContext(database),
      });
      yield* settled(() => textOf("pages").startsWith("Pages: pico"));
      expect(document.documentElement.style.getPropertyValue("--background")).toBe(
        "light-dark(#fdf6e3, #002b36)",
      );
    }).pipe(Effect.scoped),
);

it.effect(
  "writes the colors of the pico it showed last before the app has said which pico it is for",
  () =>
    Effect.gen(function* () {
      const database = yield* Layer.build(deviceDbAt());
      localStorage.setItem(
        "pico/ui/theme:/",
        json({ ...Theme.defaults, background: { light: "#fdf6e3", dark: "#002b36" } }),
      );
      localStorage.setItem("pico/ui/theme-last", "/");
      const { shell } = yield* phoneShell(Effect.never);
      launchPhone({
        shell,
        content,
        importEntry: () => Effect.succeed({ default: waiting }),
        store: Layer.succeedContext(database),
      });
      expect(document.documentElement.style.getPropertyValue("--background")).toBe(
        "light-dark(#fdf6e3, #002b36)",
      );
    }).pipe(Effect.scoped),
);

it.effect(
  "removes a token that only the colors of the pico shown last had added once it shows another pico",
  () =>
    Effect.gen(function* () {
      const database = yield* Layer.build(deviceDbAt());
      const store = Context.get(database, KeyValueStore.KeyValueStore);
      yield* store.set(
        "/pico/ui/started",
        json({
          page: "aaaaaaaaaaaa",
          plugins: [
            { package: "@acme/listing", name: "pico/workspaces-ui", status: { _tag: "On" } },
          ],
        }),
      );
      localStorage.setItem(
        "pico/ui/theme:/other/",
        json({ ...Theme.defaults, "acme-x-glow": { light: "#fff", dark: "#000" } }),
      );
      localStorage.setItem("pico/ui/theme-last", "/other/");
      const gate = yield* Deferred.make<void>();
      const { shell } = yield* phoneShell(Effect.as(Deferred.await(gate), "{"));
      launchPhone({
        shell,
        content,
        importEntry: () => Effect.succeed({ default: waiting }),
        store: Layer.succeedContext(database),
      });
      expect(document.documentElement.style.getPropertyValue("--acme-x-glow")).not.toBe("");
      yield* Deferred.succeed(gate, undefined);
      yield* settled(() => textOf("pages").startsWith("Pages: pico"));
      expect(document.documentElement.style.getPropertyValue("--acme-x-glow")).toBe("");
    }).pipe(Effect.scoped),
);

it.effect("keeps the pico it shows, so the next start writes its colors first", () =>
  Effect.gen(function* () {
    localStorage.removeItem("pico/ui/theme-last");
    const database = yield* Layer.build(deviceDbAt());
    const store = Context.get(database, KeyValueStore.KeyValueStore);
    yield* store.set(
      "/pico/ui/started",
      json({
        page: "aaaaaaaaaaaa",
        plugins: [{ package: "@acme/listing", name: "pico/workspaces-ui", status: { _tag: "On" } }],
      }),
    );
    const { shell } = yield* phoneShell(Effect.succeed("{"));
    launchPhone({
      shell,
      content,
      importEntry: () => Effect.succeed({ default: waiting }),
      store: Layer.succeedContext(database),
    });
    yield* settled(() => textOf("pages").startsWith("Pages: pico"));
    expect(localStorage.getItem("pico/ui/theme-last")).toBe("/");
  }).pipe(Effect.scoped),
);

it.effect(
  "tells the app that it is at the bottom of its stack, and has no Hosts button of its own while the app has a bar",
  () =>
    Effect.gen(function* () {
      const phone = yield* phoneShell(Effect.succeed("{"));
      launch(phone);
      yield* settled(() => textOf("pages") !== "");
      yield* settled(() => phone.bar.root.length > 0);
      expect(phone.bar.root).toStrictEqual([true]);
      expect(document.querySelector<HTMLElement>("#bar .pico-bar-text")?.hidden).toBe(true);
      expect(document.querySelector("#pages .pico-tab")?.classList.contains("pico-barred")).toBe(
        true,
      );
    }),
);

it.effect("has no Hosts button until the app has said whether it has a bar", () =>
  Effect.gen(function* () {
    const phone = yield* phoneShell(Effect.succeed("{"));
    phone.bar.has = "pending";
    launch(phone);
    yield* settled(() => phone.bar.root.length > 0);
    yield* settled(() => textOf("pages") !== "");
    expect(document.querySelector<HTMLElement>("#bar .pico-bar-text")?.hidden).toBe(true);
  }),
);

it.effect(
  "keeps its Hosts button when the app has no bar, as an app from before the bar has no atRoot call",
  () =>
    Effect.gen(function* () {
      const phone = yield* phoneShell(Effect.succeed("{"));
      phone.bar.has = false;
      launch(phone);
      yield* settled(() => phone.bar.root.length > 0);
      yield* settled(() => textOf("pages") !== "");
      expect(document.querySelector<HTMLElement>("#bar .pico-bar-text")?.hidden).toBe(false);
      expect(document.querySelector("#pages .pico-tab")?.classList.contains("pico-barred")).toBe(
        false,
      );
    }),
);

it.effect(
  "shows the host's name and icon under the title of a page above home, and not on home",
  () =>
    Effect.gen(function* () {
      const phone = yield* phoneShell(Effect.succeed("{"));
      launch(phone);
      yield* settled(() => textOf("pages") !== "");
      yield* phone.named({ name: "Trainer", hostId: "a".repeat(64) });
      const line = () => document.querySelector<HTMLElement>("#bar .pico-bar-host");
      yield* settled(() => line()?.textContent === "Trainer");
      expect(line()?.hidden).toBe(true);
      expect(line()?.querySelector("svg.host-mark")).not.toBeNull();
    }),
);

// A form that the page opens as the real Dialog kit does, in a wrapper below the body, as the workspaces' rename form is.
const FormMessage = UiSchema.TaggedEnum({ Opened: {}, Closed: {} });
const Form = Html.component({
  name: "Form",
  props: Schema.Struct({}),
  model: Schema.Struct({ open: Schema.Boolean }),
  message: FormMessage,
}).make({
  init: () => ({ open: false }),
  update: { Opened: ($) => $.evolve({ open: true }), Closed: ($) => $.evolve({ open: false }) },
  view: (h, model) =>
    Dialog.Dialog(h, {
      props: { open: model.open },
      onEmit: {
        RequestedOpen: () => FormMessage.Opened(),
        RequestedClose: () => FormMessage.Closed(),
        Settled: () => undefined,
      },
      view: (dialog) =>
        h.div(
          h.button.attr("data-open-form", "").on("click", FormMessage.Opened()).children("Open"),
          dialog
            .portal(h.div)
            ?.children(
              dialog
                .viewport(h.div)
                .children(
                  dialog
                    .popup(h.div)
                    .children(
                      dialog.title(h.h2).children("Rename"),
                      dialog.close(h.button).children("Cancel"),
                    ),
                ),
            ),
        ),
    }),
});

it.effect(
  "says that it is not at the bottom of its stack while a menu or a dialog of the page is open",
  () =>
    Effect.gen(function* () {
      const phone = yield* phoneShell(Effect.succeed("{"));
      launch(phone);
      yield* settled(() => phone.bar.root.length > 0);
      const closed = document.createElement("div");
      closed.setAttribute("role", "menu");
      closed.setAttribute("data-closed", "");
      document.body.append(closed);
      const outer = document.createElement("div");
      const wrapper = document.createElement("div");
      outer.append(wrapper);
      document.body.append(outer);
      yield* BrowserHost.mountEffect(Form, {}, wrapper, { head: false, key: "form" });
      yield* settled(() => wrapper.querySelector("[data-open-form]") !== null);
      wrapper.querySelector<HTMLElement>("[data-open-form]")?.click();
      yield* settled(() => phone.bar.root.at(-1) === false);
      [...wrapper.querySelectorAll("button")].find((b) => b.textContent === "Cancel")?.click();
      yield* settled(() => phone.bar.root.at(-1) === true);
      expect(phone.bar.root).toStrictEqual([true, false, true]);
    }),
);
