import * as Feature from "effect/ui/Feature";
import { fileMention, isFileMentionId } from "@usepico/files-tools/api";
import { readMention } from "@usepico/mentions/api";
import { Links } from "@usepico/ui/client";
import { FileAt, FilePage } from "../api.ts";
import type { Line } from "../schemas.ts";

const scheme = /^[a-z][a-z0-9+.-]*:/iu;
const phoneScheme = /^(?:tel|sms):/iu;
const lineSuffix = /:(\d+)(?:-(\d+))?(?::\d+)?$/u;

const normalized = (path: string) => {
  const [first = "", ...rest] = path.split("/");
  const parts: Array<string> = [];
  for (const part of rest) {
    if (part === "" || part === ".") continue;
    if (part !== "..") parts.push(part);
    else if (parts.length > 0 && parts.at(-1) !== "..") parts.pop();
    else if (first === "~") parts.push(part);
  }
  return [first, ...parts].join("/") || "/";
};

const decoded = (text: string) => {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
};

const lineOf = (from: string, to: string | undefined): Line | undefined => {
  const range = { from: Number(from), to: Number(to ?? from) };
  return range.from >= 1 && range.to >= range.from ? range : undefined;
};

const pathOf = (href: string, base: string | null) => {
  const [target = ""] = href.split("#", 1);
  if (target === "" || target.startsWith("//") || phoneScheme.test(target)) return undefined;
  const suffix = lineSuffix.exec(target);
  const text = suffix === null ? target : target.slice(0, suffix.index);
  if (text === "" || scheme.test(text)) return undefined;
  const path = decoded(text);
  const line = suffix === null ? undefined : lineOf(suffix[1] ?? "", suffix[2]);
  const absolute = path.startsWith("/") || path === "~" || path.startsWith("~/");
  if (!absolute && base === null) return undefined;
  const whole = normalized(absolute ? path : `${base}/${path}`);
  return { path: whole, ...(line === undefined ? {} : { line }) };
};

export const claimPaths = Links.on("final", (link) => {
  if (link.target !== null) return link;
  const props = pathOf(link.href, link.base);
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
