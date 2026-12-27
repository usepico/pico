import { readdirSync, readFileSync } from "node:fs";
import { expect, it } from "vitest";

const plugins = `${import.meta.dirname}/../plugins`;

it("gives every plugin of pico's own a description in its package.json: one sentence for the Plugins page", () => {
  const missing = readdirSync(plugins).flatMap((folder) => {
    let text: string;
    try {
      text = readFileSync(`${plugins}/${folder}/package.json`, "utf8");
    } catch {
      return [];
    }
    const { description } = JSON.parse(text) as { readonly description?: unknown };
    return typeof description === "string" && description.trim() !== "" ? [] : [folder];
  });
  expect(missing).toStrictEqual([]);
});
