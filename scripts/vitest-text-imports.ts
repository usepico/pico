import type { Plugin } from "vite";

const attributes = /\bwith\s*\{/u;

// Bun imports a file `with { type: "text" }` as its contents, and a .md file without it as HTML.
// Vite drops import attributes before it resolves an import, so each text import becomes Vite's ?raw.
export const textImports: Plugin = {
  name: "text-imports",
  transform(code) {
    if (!attributes.test(code)) return null;
    const ends = this.parse(code).body.flatMap((node) =>
      (node.type === "ImportDeclaration" ||
        node.type === "ExportNamedDeclaration" ||
        node.type === "ExportAllDeclaration") &&
      node.source !== null &&
      node.attributes.some(
        ({ key, value }) =>
          (key.type === "Identifier" ? key.name : key.value) === "type" && value.value === "text",
      )
        ? [node.source.end - 1]
        : [],
    );
    if (ends.length === 0) return null;
    let raw = code;
    for (const end of ends.toReversed()) raw = `${raw.slice(0, end)}?raw${raw.slice(end)}`;
    return { code: raw, map: null };
  },
};
