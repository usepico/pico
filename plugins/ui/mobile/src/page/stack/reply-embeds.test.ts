// @vitest-environment happy-dom
import { beforeEach, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import conversationUi from "@usepico/conversation-ui/ui";
import composerUi from "@usepico/composer-ui/ui";
import { typeInto } from "@usepico/composer-ui/testing";
import imagesUi from "@usepico/images-ui/ui";
import markdownUi from "@usepico/markdown-ui/ui";
import modelsUi from "@usepico/models-ui/ui";
import { Entries } from "@usepico/ui/client";
import { Entry, SessionId } from "@usepico/transcript/api";
import { StackStore } from "@usepico/ui-mobile/stack-store";
import workspacesUi from "@usepico/workspaces-ui/ui";
import { demo, phoneWith, settled } from "../../../test/phone.ts";

beforeEach(() => {
  HTMLElement.prototype.showPopover = () => {};
  HTMLElement.prototype.hidePopover = () => {};
  window.matchMedia = () => ({ matches: true }) as never;
});

// A 1x1 PNG.
const pixel = Uint8Array.fromBase64(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/VscvDQAAAABJRU5ErkJggg==",
);

// The entries of every session: one reply whose text has an image, with the embed of its copy.
const replies = Layer.succeed(
  Entries,
  Entries.of({
    of: (session) =>
      Stream.make([
        Schema.decodeSync(Entry)({
          seq: 5,
          session,
          at: 1000,
          kind: "model-result",
          key: null,
          data: {
            _tag: "Reply",
            content: [{ type: "text", text: "Here: ![shot](/w/shot.png) done" }],
            embeds: [
              {
                path: "/w/shot.png",
                type: "pico/images-ui/image",
                data: {
                  session: SessionId.make(session),
                  hash: "a".repeat(64),
                  mime: "image/png",
                  width: 1,
                  height: 1,
                },
              },
            ],
          },
        }),
      ]).pipe(Stream.concat(Stream.never)),
    latest: () => Stream.never,
    load: () => Stream.never,
  }),
);

const phone = phoneWith([demo], {
  uis: [workspacesUi, conversationUi, composerUi, modelsUi, markdownUi, imagesUi],
  entries: replies,
  answers: { "pico/images/read": { mime: "image/png", data: pixel } },
});

const store = StackStore.layer("a/").pipe(Layer.provide(KeyValueStore.layerMemory));

it.effect("shows the picture of a reply between its words on the phone's session page", () =>
  Effect.gen(function* () {
    const { press, button, header, pages } = yield* phone;
    yield* press("New session");
    const field = () => pages.querySelector("[data-message-field]");
    yield* settled(() => field() !== null);
    const area = field();
    if (area === null) return yield* Effect.die("no message field");
    typeInto(area, "show me");
    yield* settled(() => header() === "show me");
    yield* press("Select model");
    yield* settled(() => document.querySelector('[role="option"]') !== null);
    document.querySelector<HTMLElement>('[role="option"]')?.click();
    yield* settled(() => button("Send")?.hasAttribute("disabled") === false);
    yield* press("Send");
    const shown = () => pages.querySelector('[aria-label="Agent"] p');
    yield* settled(() => shown()?.querySelector("img") != null);
    expect(
      [...(shown()?.childNodes ?? [])].map((node) =>
        node instanceof Element
          ? (node.querySelector("img")?.getAttribute("alt") ?? "?")
          : node.textContent,
      ),
    ).toStrictEqual(["Here: ", "shot", " done"]);
  }).pipe(Effect.provide(store), Effect.scoped),
);
