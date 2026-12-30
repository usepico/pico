import { parseMentions } from "@usepico/mentions/api";
import type { Opened } from "@usepico/composer-ui/api";

const opening =
  /[\p{Ps}\p{Pi}"'\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\s\uFF0C\u3002\u3001\uFF1B\uFF1A\uFF01\uFF1F\u2026\u2014\uFF5E\u3009\u300B\u300D\u300F\u3011\u3015\u3017\u3019\u301B\uFF09\uFF3D\uFF5D]/u;

// The @ the caret is in the word of, and what follows it. An @ opens the list at a line start, after white space or an
// opening mark, and right after a character of a script written without spaces or after full-width and CJK punctuation, since that text has no space after it; a chip counts as white space.
export const triggerOf = ({
  text,
  caret,
}: {
  readonly text: string;
  readonly caret: number;
}): Opened | null => {
  let floor = 0;
  for (const { start, end } of parseMentions(text)) {
    if (start < caret && caret < end) return null;
    if (end <= caret) floor = end;
    else break;
  }
  for (let at = caret - 1; at >= floor; at--) {
    const char = text[at];
    if (char === undefined || /\s/u.test(char)) return null;
    if (char !== "@") continue;
    const lead = /(.)$/su.exec(text.slice(floor, at))?.[1] ?? "";
    if (lead === "" || opening.test(lead))
      return {
        from: at,
        to: caret,
        query: text.slice(at + 1, caret),
        next: text.slice(caret, caret + 1),
      };
    return null;
  }
  return null;
};
