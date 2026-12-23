import { describe, expect, it } from "@effect/vitest";
import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import { Actions } from "@usepico/kernel-api";
import { InputId, LoopApi } from "@usepico/loop/api";
import { fable } from "@usepico/models/testing";
import { read, runsEnded, S1, search, withHistory } from "../test/history.ts";

const allowedNames = ["pico/history", "pico/transcript", "pico/tools"];
const allowedPackages = [
  "@usepico/fts/words",
  "@usepico/kernel-api",
  "@usepico/loop/api",
  "@usepico/sqlite",
  "@usepico/time-text",
  "@usepico/tools/api",
  "@usepico/transcript/api",
];

describe("pico/history knows no plugin but pico/transcript, pico/tools and pico/loop's entries", () => {
  it.effect(
    "its source names no other plugin, imports only Input and ModelResult from pico/loop, and calls no action by name",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const dir = import.meta.dirname;
        const files = (yield* fs.readDirectory(dir, { recursive: true })).filter(
          (file) => file.endsWith(".ts") && !file.endsWith(".test.ts"),
        );
        const sources = yield* Effect.forEach(files, (file) => fs.readFileString(`${dir}/${file}`));
        const all = sources.join("\n");
        const names = new Set(all.match(/\bpico\/[a-z0-9-]+/gu));
        const packages = new Set(all.match(/@usepico\/[a-z0-9-]+(\/[a-z0-9-]+)?/gu));
        const fromLoop = [...all.matchAll(/import \{([^}]*)\} from "@usepico\/loop\/api"/gu)]
          .flatMap((match) => (match[1] ?? "").split(","))
          .map((name) => name.trim())
          .filter((name) => name !== "");
        expect([...names].filter((name) => !allowedNames.includes(name))).toEqual([]);
        expect([...packages].filter((name) => !allowedPackages.includes(name))).toEqual([]);
        expect(fromLoop.toSorted()).toEqual(["Input", "ModelResult"]);
        expect(all).not.toMatch(/Actions\.find|Kernel\.(call|subscribe)/u);
      }).pipe(Effect.provide(BunFileSystem.layer)),
  );

  it.effect(
    "boots beside pico/loop with no other plugin, and finds an input acme/notes sent with its sender verbatim",
    () =>
      withHistory(
        Effect.gen(function* () {
          yield* Actions.call(LoopApi.actions.create, { id: S1, cwd: "/tmp", model: fable });
          const sent = yield* Actions.call(LoopApi.actions.send, {
            session: S1,
            id: InputId.make("01KDVDNAZ9GMVY4WD7SY5WWXHK"),
            text: "file the beaver notes",
          });
          if (sent._tag !== "Sent") return yield* Effect.die(`send answered ${sent._tag}`);
          yield* runsEnded(S1, 1);
          const { messages } = yield* Effect.andThen(
            Effect.repeat(read({ session: S1 }), {
              until: ({ messages: shown }) => shown.length === 2,
            }),
            read({ session: S1, order: "asc" }),
          );
          expect(messages.map(({ role, from, text }) => ({ role, from, text }))).toEqual([
            { role: "user", from: "acme/notes", text: "file the beaver notes" },
            { role: "assistant", from: undefined, text: "ok" },
          ]);
          const fromNotes = yield* search({ query: "beaver", from: ["acme/notes"] });
          expect(fromNotes.hits.map(({ seq, from }) => ({ seq, from }))).toEqual([
            { seq: sent.seq, from: "acme/notes" },
          ]);
          expect((yield* search({ query: "beaver", from: ["pico/server"] })).hits).toEqual([]);
        }),
      ),
  );
});
