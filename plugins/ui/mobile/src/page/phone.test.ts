// @vitest-environment happy-dom
import { beforeEach, expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Feature from "effect/ui/Feature";
import * as Html from "effect/ui/html/Html";
import * as Query from "effect/ui/Query";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Icons, Tabs, Theme, UiPlugin } from "@usepico/ui/client";
import type { ImportEntry } from "@usepico/ui-page/front-end";
import { launchPhone } from "@usepico/ui-mobile/phone";
import { deviceDbAt } from "@usepico/ui-page/testing";
import { phoneDocument, settled, textOf } from "../../test/document.ts";
import { phoneShell } from "../../test/shell.ts";

const json = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));

beforeEach(() => {
  phoneDocument();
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
