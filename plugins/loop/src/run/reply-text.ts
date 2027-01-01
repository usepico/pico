import type { Reply } from "@usepico/models/api";

type Content = Reply["content"];

// The content to store: the model's own parts, with the text of each text part taken from the
// handlers' answer. Anything else in the answer is a difference, named in `differences` without
// quoting the reply.
export const keptContent = (
  modelled: Content,
  answered: Content,
): { readonly content: Content; readonly differences: ReadonlyArray<string> } => {
  if (answered.length !== modelled.length)
    return {
      content: modelled,
      differences: [`${modelled.length} parts in the reply, ${answered.length} in the answer`],
    };
  const differences: Array<string> = [];
  const content = modelled.map((part, index) => {
    const changed = answered[index];
    if (part.type === "text" && changed?.type === "text") {
      if (changed.text !== part.text && changed.text.trim() === "") {
        differences.push(`part ${index} is text, and the answer's is blank`);
        return part;
      }
      return changed.text === part.text ? part : { ...part, text: changed.text };
    }
    if (JSON.stringify(changed) !== JSON.stringify(part))
      differences.push(`part ${index} is ${part.type}, and the answer's differs`);
    return part;
  });
  return differences.length === 0 ? { content, differences } : { content: modelled, differences };
};
