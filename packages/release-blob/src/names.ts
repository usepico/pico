const windowsDeviceName = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\..*)?$/iu;
const unsafeCharacter = /[<>:"\\|?*]/u;
const hasControlCharacter = (name: string): boolean => {
  for (let at = 0; at < name.length; at++) {
    const code = name.charCodeAt(at);
    if (code < 0x20 || code === 0x7f) return true;
  }
  return false;
};

const componentProblem = (name: string): string | undefined => {
  if (name === "" || name === "..") return `has the folder name "${name}"`;
  if (unsafeCharacter.test(name) || hasControlCharacter(name))
    return `has a folder or file name with a character that a path cannot hold on every system: ${JSON.stringify(name)}`;
  if (name.endsWith(".") || name.endsWith(" "))
    return `has a name that ends in "." or a space: ${JSON.stringify(name)}`;
  if (windowsDeviceName.test(name)) return `has the Windows device name ${JSON.stringify(name)}`;
  return undefined;
};

export const pathProblem = (path: string): string | undefined => {
  for (const name of path.split("/")) {
    const problem = componentProblem(name);
    if (problem !== undefined) return problem;
  }
  return undefined;
};

// Two paths that fold to one key name the same file on a case-insensitive or Unicode-normalizing file system.
export const foldKey = (path: string): string =>
  path.normalize("NFD").toLowerCase().normalize("NFD");

export const parentOf = (path: string): string => path.slice(0, Math.max(path.lastIndexOf("/"), 0));

// A link must stay inside the top folder that holds it, whatever folder that is rebuilt into. ".." may only start a
// target: the parents of a link are real folders, so leading ".." climbs through folders, and the names after it
// lead down to places that lie inside the top folder as well.
export const linkProblem = (path: string, target: string): string | undefined => {
  if (target === "" || target.includes("\u0000") || target.includes("\\"))
    return `is a link with the target ${JSON.stringify(target)}`;
  if (/^[A-Za-z]:/u.test(target))
    return `is a link with the absolute target ${JSON.stringify(target)}`;
  const names = target.split("/");
  let ups = 0;
  while (names[ups] === "..") ups++;
  if (names.slice(ups).some((name) => name === "" || name === ".."))
    return `is a link whose target ${JSON.stringify(target)} has ".." after a name, or an empty name such as the one before a leading "/"`;
  if (ups > path.split("/").length - 2)
    return `is a link whose target ${JSON.stringify(target)} leaves its folder`;
  return undefined;
};
