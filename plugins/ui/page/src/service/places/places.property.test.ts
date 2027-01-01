import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { property, withRerunHint } from "@usepico/kernel/testing";
import { deviceFile } from "../../../test/drafts.ts";
import { keptBy, lastOf, openPlaces, reload, type Window } from "../../../test/places.ts";
import { placesPerTab } from "./device-places.ts";

const tabs = ["tab-1", "tab-2", "tab-3"] as const;
const tab = Schema.Literals(tabs);
const contents = Array.from({ length: placesPerTab + 3 }, (_, n) => `file-${n}`);
const content = Schema.Literals(contents);
const Command = Schema.Union([
  Schema.TaggedStruct("Keep", { tab, content, top: Schema.Literals([0, 120, 900, 5000]) }),
  Schema.TaggedStruct("Keep", { tab, content, top: Schema.Literals([0, 120, 900, 5000]) }),
  Schema.TaggedStruct("Keep", { tab, content, top: Schema.Literals([0, 120, 900, 5000]) }),
  Schema.TaggedStruct("Read", { tab, content }),
  Schema.TaggedStruct("Close", { tab }),
  Schema.TaggedStruct("Reopen", { tab }),
  Schema.TaggedStruct("Restart", { ending: Schema.Literals(["close", "reload"]) }),
]);
const part = Schema.Array(Command).check(Schema.isMaxLength(40));

const play = (all: ReadonlyArray<typeof Command.Type>) =>
  Effect.gen(function* () {
    const file = yield* deviceFile;
    let window: Window = yield* openPlaces(file);
    // What a reader of each tab should find, the content kept longest ago first, and the tabs a restart
    // would find in the layout.
    const model = new Map<string, Array<[string, number]>>();
    const open = new Set<string>(tabs);
    const everywhere = () => [...model.keys()];
    const expectAll = (when: string) =>
      Effect.gen(function* () {
        for (const t of tabs)
          for (const c of contents) {
            const want = model.get(t)?.find(([name]) => name === c)?.[1];
            expect(yield* lastOf(window, t, c), `${t} ${c} ${when}`).toStrictEqual(
              want === undefined ? null : { top: want },
            );
          }
      });
    for (const command of all) {
      switch (command._tag) {
        case "Keep": {
          yield* keptBy(window, command.tab, command.content, { top: command.top });
          const list = (model.get(command.tab) ?? []).filter(([name]) => name !== command.content);
          list.push([command.content, command.top]);
          model.set(command.tab, list.slice(-placesPerTab));
          break;
        }
        case "Read": {
          const want = model.get(command.tab)?.find(([name]) => name === command.content)?.[1];
          expect(yield* lastOf(window, command.tab, command.content)).toStrictEqual(
            want === undefined ? null : { top: want },
          );
          break;
        }
        case "Close":
          open.delete(command.tab);
          break;
        case "Reopen":
          open.add(command.tab);
          break;
        case "Restart":
          if (command.ending === "close") {
            yield* window.places.written;
            yield* window.close;
          } else yield* reload(window, file);
          window = yield* openPlaces(file);
          yield* window.places.keepOnly([...open]);
          for (const t of everywhere()) if (!open.has(t)) model.delete(t);
          yield* expectAll(`after a restart by ${command.ending}`);
          break;
      }
    }
    yield* expectAll("at the end");
    return true;
  }).pipe(Effect.scoped);

describe("the places of a window's tabs", () => {
  it.effect.prop(
    "read back as a list of each tab's places, as restarts by close or by reload left them",
    [part],
    withRerunHint(([commands]) => play(commands)),
    property({ runs: 60, dailyRuns: 1_000, size: 40 }),
  );
});
