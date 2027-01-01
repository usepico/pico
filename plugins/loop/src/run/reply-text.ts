import * as Equal from "effect/Equal";
import type { Reply } from "@usepico/models/api";

type Content = Reply["content"];

export const keptContent = (modelled: Content, answered: Content): Content | string => {
  if (answered.length !== modelled.length)
    return `${modelled.length} parts in the reply, ${answered.length} in the answer`;
  const content: Array<Content[number]> = [];
  for (const [index, part] of modelled.entries()) {
    const changed = answered[index];
    if (part.type === "text" && changed?.type === "text") {
      content.push({ ...part, text: changed.text });
    } else if (Equal.equals(changed, part)) {
      content.push(part);
    } else {
      return `part ${index} is ${part.type}, and the answer's ${changed?.type === part.type ? `${part.type} differs` : `is ${changed?.type}`}`;
    }
  }
  return content;
};
