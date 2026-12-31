import { isSupportedLanguage } from "@pierre/highlights";

const plain = new Set(["plain", "plaintext", "text", "txt"]);

const byName: Readonly<Record<string, string>> = {
  dockerfile: "dockerfile",
  makefile: "makefile",
  gnumakefile: "makefile",
};

export const languageOf = (path: string): string | undefined => {
  const name = (path.split("/").at(-1) ?? "").toLowerCase();
  const language =
    byName[name] ?? (name.includes(".") ? name.slice(name.lastIndexOf(".") + 1) : "");
  return plain.has(language) || !isSupportedLanguage(language) ? undefined : language;
};
