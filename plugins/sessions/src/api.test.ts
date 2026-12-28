import { describe, expect, it } from "@effect/vitest";
import * as Schema from "effect/Schema";
import { SessionsApi } from "./api.ts";

describe("the spawn action", () => {
  it("takes the model as an object with its properties and its description inline, which every provider's tool schema accepts", () => {
    const { schema, definitions } = Schema.toJsonSchemaDocument(SessionsApi.actions.spawn.input);
    expect(definitions).toStrictEqual({});
    expect(JSON.stringify(schema)).not.toContain("$ref");
    expect(schema).toMatchObject({
      properties: {
        model: {
          type: "object",
          properties: { provider: {}, model: {}, effort: {} },
          description: expect.stringContaining("model"),
        },
      },
    });
  });
});
