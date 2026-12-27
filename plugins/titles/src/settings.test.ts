import { describe, expect, it } from "@effect/vitest";
import * as Schema from "effect/Schema";
import { titles } from "@usepico/titles";

describe("the settings of pico/titles", () => {
  it("take no model, or a model with provider, model and effort", () => {
    const decode = Schema.decodeUnknownSync(titles.settings as Schema.Decoder<unknown>);
    expect(decode({})).toStrictEqual({});
    const model = { provider: "acme", model: "small", effort: "low" };
    expect(decode({ model })).toStrictEqual({ model });
    expect(() => decode({ model: "small" })).toThrow();
  });
});
