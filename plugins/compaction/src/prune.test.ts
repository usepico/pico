import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import {
  calling,
  compact,
  create,
  type Kit,
  S1,
  shown,
  text,
  untilRunEnds,
  withKernel,
} from "../test/compaction.ts";

// S1 has a run per word, in order, each with one tool call before its text reply, and the
// compaction after the runs named before it.
const runs = (kit: Kit, before: ReadonlyArray<string>, after: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    yield* create();
    let sent = 0;
    const run = (word: string) =>
      Effect.gen(function* () {
        sent += 1;
        yield* kit.send(sent, word);
        yield* kit.answer(calling(`c${sent}`));
        yield* kit.answer(text(`${word} done`));
        yield* untilRunEnds(sent);
      });
    for (const word of before) yield* run(word);
    const compacting = yield* Effect.forkChild(compact());
    yield* kit.answer(text("SUMMARY-1"));
    expect(yield* Fiber.join(compacting)).toMatchObject({ _tag: "Compacted" });
    for (const word of after) yield* run(word);
    yield* kit.send(sent + 1, "last");
    return yield* kit.answer(text("last done"));
  });

const withIndex = (kit: Kit) =>
  Effect.flatMap(FileSystem.FileSystem, (fs) =>
    Effect.andThen(
      fs.makeDirectory(`${kit.pruneData}/${S1}`, { recursive: true }),
      fs.writeFileString(`${kit.pruneData}/${S1}/INDEX.md`, "- a.txt — where? here\n"),
    ),
  ).pipe(Effect.provide(BunFileSystem.layer), Effect.orDie);

describe("pico/compaction with pico/prune", () => {
  it.effect(
    "sends the summary, then the entries after the compaction as pico/prune leaves them: the ended runs' inputs and last replies, the open run, and the INDEX notice",
    () =>
      withKernel(
        (kit) =>
          Effect.gen(function* () {
            yield* withIndex(kit);
            const request = yield* runs(kit, ["first", "second"], ["third"]);
            const [summary, ...rest] = shown(request.messages);
            expect(summary).toContain("<summary>\nSUMMARY-1\n</summary>");
            expect(rest.slice(0, -1)).toEqual([
              "user: third",
              "assistant: third done",
              "user: last",
            ]);
            expect(rest.at(-1)).toMatch(/^user: \[from pico\/prune\]\n.*INDEX\.md\n- a\.txt/u);
          }),
        { prune: true },
      ),
  );

  it.effect(
    "without pico/prune sends the summary, then every entry after the compaction, so pico/prune's part is only what it removes",
    () =>
      withKernel((kit) =>
        Effect.gen(function* () {
          const request = yield* runs(kit, ["first", "second"], ["third"]);
          const [summary, ...rest] = shown(request.messages);
          expect(summary).toContain("<summary>\nSUMMARY-1\n</summary>");
          expect(rest).toEqual([
            "user: third",
            "assistant: call c3",
            "result c3: ok",
            "assistant: third done",
            "user: last",
          ]);
        }),
      ),
  );
});
