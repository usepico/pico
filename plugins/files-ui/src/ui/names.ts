import type { Viewer } from "../api.ts";

export const byOrder = (a: Viewer, b: Viewer) =>
  a.order !== b.order ? a.order - b.order : a.type < b.type ? -1 : a.type > b.type ? 1 : 0;

const pluginOf = (type: string) => type.split("/").slice(0, 2).join("/");

export const labelsOf = (types: ReadonlyArray<string>) =>
  types.map((type) => {
    const plugin = pluginOf(type);
    return types.filter((other) => pluginOf(other) === plugin).length > 1
      ? `${plugin} · ${type.slice(type.lastIndexOf("/") + 1)}`
      : plugin;
  });

export interface Crumb {
  readonly name: string;
  readonly path: string;
}

export const crumbsOf = (path: string): ReadonlyArray<Crumb> => {
  const home = path === "~" || path.startsWith("~/");
  const parts: Array<string> = [];
  for (const part of (home ? path.slice(1) : path).split("/")) {
    if (part === "" || part === ".") continue;
    if (part !== "..") parts.push(part);
    else if (home && parts.at(-1) !== undefined && parts.at(-1) !== "..") parts.pop();
    else if (home) parts.push(part);
    else parts.pop();
  }
  const root = home ? "~" : "";
  return [
    { name: home ? "~" : "/", path: home ? "~" : "/" },
    ...parts.map((name, at) => ({ name, path: `${root}/${parts.slice(0, at + 1).join("/")}` })),
  ];
};

export const basename = (path: string) => crumbsOf(path).at(-1)?.name ?? "/";

export const join = (folder: string, name: string) =>
  folder.endsWith("/") ? `${folder}${name}` : `${folder}/${name}`;

const crumbWidth = (name: string) => Math.ceil(name.length * 7.2) + 20;
const moreWidth = 34;

export const fitCrumbs = (crumbs: ReadonlyArray<Crumb>, room: number | null) => {
  const ancestors = crumbs.slice(0, -1);
  const last = crumbs.at(-1);
  if (room === null || last === undefined) return { hidden: [], shown: ancestors };
  let left = room - crumbWidth(last.name);
  const shown: Array<Crumb> = [];
  for (let at = ancestors.length - 1; at >= 0; at--) {
    const crumb = ancestors[at];
    if (crumb === undefined) break;
    const needed = crumbWidth(crumb.name) + (at > 0 ? moreWidth : 0);
    if (left < needed) break;
    left -= crumbWidth(crumb.name);
    shown.unshift(crumb);
  }
  while (shown.length < ancestors.length && left < moreWidth && shown.length > 0) {
    const dropped = shown.shift();
    if (dropped !== undefined) left += crumbWidth(dropped.name);
  }
  return { hidden: ancestors.slice(0, ancestors.length - shown.length), shown };
};

export const collator = new Intl.Collator("en", { numeric: true });
