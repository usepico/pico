import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { InputId, LoopApi } from "@usepico/loop/api";
import { runEnds, until } from "@usepico/loop/testing";
import { Actions } from "@usepico/kernel-api";
import { called, resultsIn, said, toolSchemasIn } from "@usepico/pi-providers/testing";
import { create, html, S1, site, tempDir, withFetch } from "../test/fetch.ts";

const input = InputId.make("01KDVDNAZ9GMVY4WD7SY5WWXHK");

const ask = Effect.gen(function* () {
  yield* create(S1);
  yield* Actions.call(LoopApi.actions.send, { session: S1, id: input, text: "看看" });
  yield* until(S1, runEnds(1));
});

const schemaOf = (body: unknown, tool: string) => {
  const schema = toolSchemasIn(body).find(({ name }) => name === tool);
  const { description } = Object(Object(Object(schema?.input).properties).path);
  return { description: schema?.description, path: description };
};

const reads = "Also reads: http(s) URLs, web pages as markdown; ";

describe("the model's read", { timeout: 30_000 }, () => {
  it.effect(
    "says that it reads URLs, also where it describes a path, and sends no request before the model reads one",
    () =>
      Effect.gen(function* () {
        const { at, requests } = yield* site({ "/doc": html("<html><body>one</body></html>") });
        const url = `${at}/doc`;
        const first = yield* withFetch(yield* tempDir, ask, { replies: [[said("好")]] });
        const before = requests.length;
        const { bodies } = yield* withFetch(yield* tempDir, ask, {
          replies: [[called("call_1", "read", { path: url })], [said("好")]],
        });
        const tool = schemaOf(first.bodies[0], "read");
        expect(tool.description).toContain(reads);
        expect(tool.path).toContain("`Also reads:`");
        expect(schemaOf(first.bodies[0], "write").path).not.toContain("reads");
        expect([before, requests.length]).toStrictEqual([0, 1]);
        expect(resultsIn(bodies[1])).toStrictEqual([
          { call: "call_1", failed: false, text: `[${url}]\n1:one` },
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "names no URL with pico/fetch off, and fails on one as on a missing file, without a request",
    () =>
      Effect.gen(function* () {
        const { at, requests } = yield* site({ "/doc": html("<html><body>one</body></html>") });
        const url = `${at}/doc`;
        const { bodies } = yield* withFetch(yield* tempDir, ask, {
          off: true,
          replies: [
            [called("call_1", "read", { path: url })],
            [called("call_2", "read", { path: "missing.md" })],
            [said("好")],
          ],
        });
        const tool = schemaOf(bodies[0], "read");
        expect(tool.description).toContain("Read a file.");
        expect(tool.path).toContain("Absolute");
        expect(Object.values(tool).join(" ")).not.toMatch(/url|http/iu);
        expect(resultsIn(bodies[2])).toStrictEqual(
          [url, "missing.md"].map((path, at) => ({
            call: `call_${at + 1}`,
            failed: true,
            text: expect.stringContaining(`${path} does not exist. Check the path`),
          })),
        );
        expect(requests).toStrictEqual([]);
      }).pipe(Effect.scoped),
  );
});
