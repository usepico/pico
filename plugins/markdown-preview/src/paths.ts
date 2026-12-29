export const isMarkdown = (path: string) => /\.(?:md|markdown)$/iu.test(path);

export const folderOf = (path: string) => path.slice(0, path.lastIndexOf("/")) || "/";
