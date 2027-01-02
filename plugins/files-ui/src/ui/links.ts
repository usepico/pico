import * as Feature from "effect/ui/Feature";
import { fileMention, isFileMentionId } from "@usepico/files-tools/api";
import { readMention } from "@usepico/mentions/api";
import { Links } from "@usepico/ui/client";
import { FileAt, FilePage } from "../api.ts";
import { pathOfHref } from "./href.ts";

export const claimPaths = Links.on("final", (link) => {
  if (link.target !== null) return link;
  const props = pathOfHref(link.href, link.base);
  return props === undefined
    ? link
    : {
        ...link,
        target: {
          feature: FilePage[Feature.TypeId].name,
          props,
          ...("line" in props ? { at: { line: props.line } satisfies typeof FileAt.Type } : {}),
        },
      };
});

// The id of a file mention is the path as it is: `:12`, `#` and `?` are part of the name.
export const claimFileMentions = Links.on("final", (link) => {
  if (link.target !== null) return link;
  const mention = readMention(link.href);
  return mention?.type === fileMention && isFileMentionId(mention.id)
    ? { ...link, target: { feature: FilePage[Feature.TypeId].name, props: { path: mention.id } } }
    : link;
});
