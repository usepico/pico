// A checkout with core.autocrlf gives a text file CRLF line endings, which Bun's text import keeps.
export const promptText = (file: string): string =>
  file.replaceAll("\r\n", "\n").replace(/\n$/u, "");
