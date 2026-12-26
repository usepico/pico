// @vitest-environment happy-dom
import { beforeEach, expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Feature from "effect/ui/Feature";
import * as Html from "effect/ui/html/Html";
import * as Query from "effect/ui/Query";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Tabs, UiPlugin } from "@usepico/ui/client";
import { launchPhone } from "@usepico/ui-mobile/phone";
import { deviceDbAt } from "@usepico/ui-page/testing";
import { phoneDocument, settled, textOf } from "../../test/document.ts";
import { phoneShell } from "../../test/shell.ts";

let registered: Array<string> = [];
beforeEach(() => {
  registered = phoneDocument();
});

type Phone = Effect.Success<ReturnType<typeof phoneShell>>;

const launch = ({ shell }: Phone) =>
  launchPhone({
    shell,
    importBundle: () => Effect.fail("this test imports no bundle"),
    store: deviceDbAt(),
  });

const pairingPage = () => document.querySelector("dialog[open]")?.textContent ?? "";
const linkField = () => document.querySelector<HTMLInputElement>("dialog[open] input");

it.effect("shows only the pairing page while it has neither a home file nor a pairing", () =>
  Effect.gen(function* () {
    launch(yield* phoneShell());
    yield* settled(() => pairingPage() !== "");
    expect(pairingPage()).toContain("Pair this phone");
    expect(["bar", "status", "pages"].map(textOf)).toStrictEqual(["", "", ""]);
    expect(document.querySelector("dialog")?.textContent).not.toContain("Close");
    expect(document.documentElement.style.getPropertyValue("--background")).toBe(
      "light-dark(#ffffff, #09090b)",
    );
    expect(registered).toContain("--background");
  }),
);

it.effect("puts the link that started it in the form", () =>
  Effect.gen(function* () {
    const phone = yield* phoneShell();
    yield* phone.open("usepico://pair?offer=abc");
    launch(phone);
    yield* settled(() => linkField()?.value !== "" && linkField() !== null);
    expect(linkField()?.value).toBe("usepico://pair?offer=abc");
  }),
);

it.effect("says that it could not read its pairing, and starts again on a press", () =>
  Effect.gen(function* () {
    const phone = yield* phoneShell();
    phone.keychain.broken = "the keychain is locked";
    launch(phone);
    yield* settled(() => pairingPage().includes("could not read"));
    expect(pairingPage()).toContain("its saved pairing: the keychain is locked");
    [...document.querySelectorAll("button")]
      .find(({ textContent }) => textContent === "Read it again")
      ?.click();
    yield* phone.reloaded;
  }),
);

it.effect(
  "shows the bar, why there is no pico, and the session list's page when it runs on a home file, and the way to the pairing page",
  () =>
    Effect.gen(function* () {
      launch(yield* phoneShell(Effect.succeed("{")));
      yield* settled(() => textOf("status") !== "" && textOf("pages") !== "");
      expect(document.querySelector("#bar h1")?.textContent).toBe("Sessions");
      expect(textOf("status")).toMatch(/^Disconnectedthe home file is damaged: /u);
      expect(textOf("pages")).toBe("no plugin provides pico/workspaces-ui/tree");
      expect(pairingPage()).toBe("");
      document.querySelector<HTMLElement>("#bar .pico-bar-text")?.click();
      yield* settled(() => pairingPage() !== "");
      expect(pairingPage()).toContain("bun run mobile started this app");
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
const listing = UiPlugin.define(UiPlugin.api("pico/workspaces-ui", { features: [SessionList] }), {
  features: SessionList.toLayer(SessionListView).pipe(
    Layer.provide(
      Pages.toLayer(
        Tabs.useSync(
          (tabs) => () => Stream.map(tabs.all, ({ near }) => near.map(({ feature }) => feature)),
        ),
      ),
    ),
  ),
});

it.effect("tells the plugins it runs which pages it has", () =>
  Effect.gen(function* () {
    const text = "the bundle of pico/workspaces-ui";
    const sha256 = new Bun.CryptoHasher("sha256").update(text).digest("hex");
    const database = yield* Layer.build(deviceDbAt());
    const store = Context.get(database, KeyValueStore.KeyValueStore);
    yield* store.set("/bundles", `[{"plugin":"pico/workspaces-ui","sha256":"${sha256}"}]`);
    yield* store.set(`/bundle/${sha256}`, text);
    const { shell } = yield* phoneShell(Effect.succeed("{"));
    launchPhone({
      shell,
      importBundle: () => Effect.succeed({ default: listing }),
      store: Layer.succeedContext(database),
    });
    yield* settled(() => textOf("pages").startsWith("Pages: pico"));
    expect(textOf("pages")).toBe("Pages: pico/workspaces-ui/tree");
  }).pipe(Effect.scoped),
);
