// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { property, tempDir, withRerunHint } from "@usepico/kernel/testing";
import {
  deviceStore,
  item,
  registerStackHooks,
  settled,
  showOver,
  stored,
} from "../../../test/stack.ts";

registerStackHooks();

const contents = ["a", "b", "c", "d"] as const;
const Command = Schema.Union([
  Schema.TaggedStruct("Open", { content: Schema.Literals(contents) }),
  Schema.TaggedStruct("Open", { content: Schema.Literals(contents) }),
  Schema.TaggedStruct("Back", {}),
  Schema.TaggedStruct("Scroll", { top: Schema.Literals([120, 900, 5000]) }),
  Schema.TaggedStruct("Scroll", { top: Schema.Literals([120, 900, 5000]) }),
  Schema.TaggedStruct("Restart", {}),
]);
const sequence = Schema.Array(Command).check(Schema.isMaxLength(14));

const encode = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));
const SavedIds = Schema.fromJsonString(Schema.Array(Schema.Struct({ id: Schema.String })));
const decodeIds = Schema.decodeUnknownSync(SavedIds);

interface Page {
  readonly id: string;
  readonly content: string;
  // The place the page found when it was drawn, the one a restart or an open gave it.
  found: string | null;
}

// The rules: a page has an id that no closed page of this app run and no saved page has; a page keeps the
// place its reader scrolled to; closing a page ends its place; a page found again after a restart finds
// the place it had kept, and a new page finds none.
const play = (commands: ReadonlyArray<typeof Command.Type>) =>
  Effect.gen(function* () {
    const device = yield* Effect.map(tempDir, (dir) => `${dir}/device.db`);
    let phone = yield* showOver(device);
    let pages: Array<Page> = [];
    const kept = new Map<string, string>();
    let made = 0;
    const ids = () => ["home", ...pages.map(({ id }) => id)];
    const check = (when: string) => {
      expect(
        phone.shown().map((page) => page.dataset["tab"]),
        `pages ${when}`,
      ).toStrictEqual(ids());
      expect(
        phone
          .inView()
          .map((page) => page.querySelector("article")?.getAttribute("data-kept") ?? null),
        `place ${when}`,
      ).toStrictEqual([pages.at(-1)?.found ?? null]);
    };
    for (const command of commands) {
      switch (command._tag) {
        case "Open": {
          if (pages.at(-1)?.content === command.content) break;
          yield* phone.open(item(command.content));
          const at = pages.findIndex(({ content }) => content === command.content);
          if (at === -1)
            pages.push({ id: `page-${++made}`, content: command.content, found: null });
          else pages = pages.slice(0, at + 1);
          check(`after opening ${command.content}`);
          break;
        }
        case "Back": {
          if (pages.length === 0) break;
          phone.button("Back")?.click();
          phone.endSlides();
          pages.pop();
          check("after back");
          break;
        }
        case "Scroll": {
          const page = pages.at(-1);
          if (page === undefined) break;
          phone
            .inView()[0]
            ?.querySelector("article")
            ?.dispatchEvent(new CustomEvent("acme-keep", { detail: { top: command.top } }));
          kept.set(page.id, encode({ top: command.top }));
          yield* phone.places.written;
          break;
        }
        case "Restart": {
          yield* stored((json) => {
            const saved = decodeIds(json).map(({ id }) => id);
            return saved.join() === pages.map(({ id }) => id).join();
          });
          yield* phone.close;
          phone = yield* showOver(device);
          for (const id of [...kept.keys()])
            if (!pages.some((page) => page.id === id)) kept.delete(id);
          for (const page of pages) page.found = kept.get(page.id) ?? null;
          made = Math.max(0, ...pages.map(({ id }) => Number(id.slice("page-".length))));
          yield* settled(
            () => pages.length === 0 || phone.inView()[0]?.querySelector("article") != null,
          );
          check("after a restart");
          break;
        }
      }
    }
    return true;
  }).pipe(Effect.provide(deviceStore), Effect.scoped);

describe("the phone's pages over restarts", () => {
  it.effect.prop(
    "keep their ids and order, and each its own place, and a new page finds none",
    [sequence],
    withRerunHint(([commands]) => play(commands)),
    property({ runs: 40, dailyRuns: 500, size: 14 }),
  );
});
