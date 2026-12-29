import type { Mention } from "./marker.ts";

export const keyOf = (type: string, id: string) => JSON.stringify([type, id]);

export const ownerOf = (type: string) => type.split("/", 2).join("/");

// A body loses the "<" of a closing mention tag only: an opening tag cannot end the block, and a
// path may hold one. The name attribute escapes "&", quote and "<" instead.
const closingTagStart = /<(?=\s*\/\s*mention(?:[\s/>]|$))/giu;
const neutralized = (text: string) => text.replace(closingTagStart, "&lt;");
const attribute = (text: string) =>
  text
    .replace(/&/gu, "&amp;")
    .replace(/"/gu, "&quot;")
    .replace(/</gu, "&lt;")
    .replace(/[\r\n\u2028\u2029]+/gu, " ");

const block = (mention: Mention, body: string) =>
  `<mention name="${attribute(`@${mention.label}`)}" type="${mention.type}">\n${neutralized(body)}\n</mention>`;

export const expandedText = (
  text: string,
  mentions: ReadonlyArray<Mention>,
  answers: ReadonlyMap<string, string>,
) => {
  let out = "";
  let at = 0;
  const blocks = new Map<string, string>();
  for (const mention of mentions) {
    const key = keyOf(mention.type, mention.id);
    const body = answers.get(key);
    if (body === undefined) continue;
    out += `${text.slice(at, mention.start)}@${mention.label}`;
    at = mention.end;
    const blockKey = JSON.stringify([mention.label, mention.type, mention.id]);
    if (!blocks.has(blockKey)) blocks.set(blockKey, block(mention, body));
  }
  out += text.slice(at);
  return blocks.size === 0 ? text : [out, ...blocks.values()].join("\n\n");
};
