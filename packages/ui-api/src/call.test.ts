import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vitest";
import { Call } from "@usepico/ui-api";

const decodes = (value: unknown) => Exit.isSuccess(Schema.decodeUnknownExit(Call)(value));

describe("Call", () => {
  it("names an action <scope>/<name>/<key> in lowercase kebab", () => {
    expect(decodes({ action: "acme/jobs/cancel", input: { id: "j1" } })).toBe(true);
    expect(decodes({ action: "my-co/job-list/cancel-all", input: {} })).toBe(true);
    for (const action of ["notes", "a/b", "a/b/c/d", "Acme/x/y", "a/b/c-", "a//c", "a_b/c/d"])
      expect(decodes({ action, input: {} })).toBe(false);
  });

  it("takes an input whose root is an object", () => {
    expect(decodes({ action: "acme/x/y", input: { nested: [1, { a: null }] } })).toBe(true);
    for (const input of [[], [1], "id", 1, null])
      expect(decodes({ action: "acme/x/y", input })).toBe(false);
  });
});
