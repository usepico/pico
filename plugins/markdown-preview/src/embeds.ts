import { ActionName } from "@usepico/kernel-api";
import { pathOfHref } from "@usepico/files-ui/api";
import { destinations, type Embed } from "@usepico/markdown-ui/api";
import { pictureType } from "./api.ts";

const type = ActionName.make(pictureType);

let last:
  | { readonly text: string; readonly base: string; readonly embeds: ReadonlyArray<Embed> }
  | undefined;

// One embed for each destination of a picture that is a path, read as a link's href is, from base. Another
// destination, such as a web address, has none and stays a link. The same text is lexed once.
export const embedsOf = (text: string, base: string): ReadonlyArray<Embed> => {
  if (last?.text === text && last.base === base) return last.embeds;
  const embeds = destinations([text]).flatMap((href) => {
    const found = pathOfHref(href, base);
    return found === undefined ? [] : [{ path: href, type, data: { path: found.path } }];
  });
  last = { text, base, embeds };
  return embeds;
};
