import * as Feature from "effect/ui/Feature";
import { Links } from "@usepico/ui/client";
import { FilePage } from "../api.ts";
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
    : { ...link, target: { feature: FilePage[Feature.TypeId].name, props } };
});
