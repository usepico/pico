import type { Viewer } from "../api.ts";

export const byOrder = (a: Viewer, b: Viewer) =>
  a.order !== b.order ? a.order - b.order : a.type < b.type ? -1 : a.type > b.type ? 1 : 0;

const pluginOf = (type: string) => type.split("/").slice(0, 2).join("/");

// The switcher's label of each type: its plugin's name, with the type's last segment when another
// type of the same plugin is offered too.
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
    if (part === "..") parts.pop();
    else parts.push(part);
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
