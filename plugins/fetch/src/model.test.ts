import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { InputId, LoopApi } from "@usepico/loop/api";
import { runEnds, until } from "@usepico/loop/testing";
import { Actions } from "@usepico/kernel-api";
import { called, resultsIn, said, toolSchemasIn } from "@usepico/pi/testing";
import { create, html, S1, site, tempDir, withFetch } from "../test/fetch.ts";

const input = InputId.make("01KDVDNAZ9GMVY4WD7SY5WWXHK");

const ask = Effect.gen(function* () {
  yield* create(S1);
  yield* Actions.call(LoopApi.actions.send, { session: S1, id: input, text: "看看" });
  yield* until(S1, runEnds(1));
});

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
        const [readTool, writeTool] = ["read", "write"].map((tool) =>
          toolSchemasIn(first.bodies[0]).find(({ name }) => name === tool),
        );
        const pathIn = (input: unknown) =>
          Object(Object(Object(input).properties).path).description;
        expect(readTool?.description).toContain(reads);
        expect(pathIn(readTool?.input)).toContain("`Also reads:`");
        expect(pathIn(writeTool?.input)).not.toContain("reads");
        expect([before, requests.length]).toStrictEqual([0, 1]);
        expect(resultsIn(bodies[1])).toStrictEqual([
          { call: "call_1", failed: false, text: `[${url}]\n1:one` },
        ]);
      }).pipe(Effect.scoped),
  );
});
