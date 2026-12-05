import { Database } from "bun:sqlite";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { daemonOn, homeWith, parsedJson, ran } from "../test/processes.ts";

const stored = (home: string, session: string) => {
  const db = new Database(`${home}/state/pico.db`, { readonly: true });
  try {
    return db
      .query<{ seq: number; kind: string; data: string }, [string]>(
        "SELECT seq, kind, data FROM entries WHERE session_id = ? ORDER BY seq",
      )
      .all(session)
      .map(({ seq, kind, data }) => ({ seq, kind, data: parsedJson(data) }));
  } finally {
    db.close();
  }
};

describe("pico-agent smoke run", () => {
  it.live(
    "starts a run with a fake model through a plugin's command and watches it end through the plugin's stream",
    () =>
      Effect.gen(function* () {
        const home = yield* homeWith();
        yield* daemonOn(home);
        const agent = (...args: ReadonlyArray<string>) =>
          ran(home.root, [...args, "--home", home.home]);
        expect(yield* agent("daemon", "info")).toMatchObject({ code: 0, stderr: "" });
        expect((yield* agent("plugins", "status")).stdout).toContain("test/smoke    on");

        const started = yield* agent("call", "smoke_start", '{"text":"what is on the list?"}');
        expect(started).toMatchObject({ code: 0, stderr: "" });
        const { session } = parsedJson(started.stdout) as { readonly session: string };

        const watched = yield* agent(
          "subscribe",
          "smoke_transcript",
          '{"after":0}',
          "--session",
          session,
        );
        expect(watched).toMatchObject({ code: 0, stderr: "" });
        const entries = watched.stdout
          .trimEnd()
          .split("\n")
          .map(
            (line) =>
              parsedJson(line) as {
                readonly seq: number;
                readonly kind: string;
                readonly data: unknown;
              },
          );
        expect(entries.map((entry) => entry.kind)).toStrictEqual([
          "input",
          "run-start",
          "model-result",
          "run-end",
        ]);
        expect(stored(home.home, session)).toStrictEqual(
          entries.map(({ seq, kind, data }) => ({ seq, kind, data })),
        );
        expect(entries.map((entry) => entry.data)).toMatchObject([
          { from: "test/smoke", text: "what is on the list?" },
          {},
          { _tag: "Reply", content: [{ type: "text", text: "hello from the smoke model" }] },
          { _tag: "Done" },
        ]);
      }),
    60_000,
  );
});
