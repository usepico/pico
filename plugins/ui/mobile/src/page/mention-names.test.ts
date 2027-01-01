// @vitest-environment happy-dom
import { beforeEach, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import composerUi from "@usepico/composer-ui/ui";
import { typeInto } from "@usepico/composer-ui/testing";
import conversationUi from "@usepico/conversation-ui/ui";
import modelsUi from "@usepico/models-ui/ui";
import { Entries } from "@usepico/ui/client";
import { Entry } from "@usepico/transcript/api";
import workspacesUi from "@usepico/workspaces-ui/ui";
import { demo, phoneWith, settled } from "../../test/phone.ts";
import { savedStack } from "../../test/stack.ts";

beforeEach(() => {
  HTMLElement.prototype.showPopover = () => {};
  HTMLElement.prototype.hidePopover = () => {};
  window.matchMedia = () => ({ matches: true }) as never;
});

const sent = Layer.succeed(
  Entries,
  Entries.of({
    of: (session) =>
      Stream.make([
        Schema.decodeSync(Entry)({
          seq: 3,
          session,
          at: 1000,
          kind: "input",
          key: "01KDVDNAZ9GMVY4WD7SY5WV003",
          data: {
            from: "pico/server",
            text: "[@%5Bid%5D.tsx](mention:acme/files/file?id=%2Fw%2F%5Bid%5D.tsx) [@100%25.md](mention:acme/files/file?id=%2Fw%2F100%25.md)",
          },
        }),
      ]).pipe(Stream.concat(Stream.never)),
    latest: () => Stream.never,
    load: () => Stream.never,
  }),
);

const phone = phoneWith([demo], {
  uis: [workspacesUi, conversationUi, composerUi, modelsUi],
  entries: sent,
});

it.effect("names the chips of a sent message on the phone by the files' real names", () =>
  Effect.gen(function* () {
    const { press, button, header, pages } = yield* phone;
    yield* press("New session");
    const field = () => pages.querySelector("[data-message-field]");
    yield* settled(() => field() !== null);
    const area = field();
    if (area === null) return yield* Effect.die("no message field");
    typeInto(area, "open them");
    yield* settled(() => header() === "open them");
    yield* press("Select model");
    yield* settled(() => document.querySelector('[role="option"]') !== null);
    document.querySelector<HTMLElement>('[role="option"]')?.click();
    yield* settled(() => button("Send")?.hasAttribute("disabled") === false);
    yield* press("Send");
    const chips = () => [...pages.querySelectorAll('[aria-label="User"] [data-mention]')];
    yield* settled(() => chips().length === 2);
    expect(chips().map((chip) => chip.textContent)).toStrictEqual(["@[id].tsx", "@100%.md"]);
  }).pipe(Effect.provide(savedStack()), Effect.scoped),
);
