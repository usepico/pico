import type { Mention } from "./marker.ts";

export const keyOf = (type: string, id: string) => JSON.stringify([type, id]);

export const ownerOf = (type: string) => type.split("/", 2).join("/");

// One rule for text placed in a block: a sequence that would open or close a mention tag loses
// its "<". The name attribute also loses its quote and "&".
const tagStart = /<(?=\s*\/?\s*mention)/giu;
const neutralized = (text: string) => text.replace(tagStart, "&lt;");
const attribute = (text: string) =>
  neutralized(
    text
      .replace(/&/gu, "&amp;")
      .replace(/"/gu, "&quot;")
      .replace(/[\r\n\u2028\u2029]+/gu, " "),
  );

const block = (mention: Mention, body: string) =>
  `<mention name="${attribute(`@${mention.label}`)}" type="${mention.type}">\n${neutralized(body)}\n</mention>`;

export const expandedText = (
  text: string,
  mentions: ReadonlyArray<Mention>,
  answers: ReadonlyMap<string, string>,
) => {
  let out = "";
  let at = 0;
  const blocks = new Set<string>();
  for (const mention of mentions) {
    const key = keyOf(mention.type, mention.id);
    const body = answers.get(key);
    if (body === undefined) continue;
    out += `${text.slice(at, mention.start)}@${mention.label}`;
    at = mention.end;
    const shown = block(mention, body);
    blocks.add(shown);
  }
  out += text.slice(at);
  return blocks.size === 0 ? text : [out, ...blocks].join("\n\n");
};
