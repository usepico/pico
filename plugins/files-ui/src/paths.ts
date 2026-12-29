const isHomePath = (path: string) => path === "~" || path.startsWith("~/");

const normalized = (path: string) => {
  const parts: Array<string> = [];
  for (const part of path.split("/")) {
    if (part === "" || part === ".") continue;
    if (part === "..") parts.pop();
    else parts.push(part);
  }
  return `/${parts.join("/")}`;
};

export const resolvePath = (home: string, path: string): string | undefined => {
  if (isHomePath(path)) return normalized(`${home}${path.slice(1)}`);
  return path.startsWith("/") ? normalized(path) : undefined;
};

export const relativePath = (path: string) =>
  `${path} is a relative path; give an absolute path or one starting with ~/`;

export const fold = (name: string) => name.normalize("NFC").toLowerCase();
