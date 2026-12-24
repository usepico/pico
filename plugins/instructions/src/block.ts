export interface Found {
  readonly path: string;
  readonly text: string;
}

export interface Cut {
  readonly path: string;
  readonly kept: number;
  readonly size: number;
}

export const projectBudget = 32_000;

const header = "Follow these files. When they conflict, a later file wins.";

const truncated = (count: number) => `…${count} chars truncated…`;

const lineEnded = (text: string) => (text === "" || text.endsWith("\n") ? text : `${text}\n`);

const element = (path: string, text: string) => `<file path="${path}">\n${lineEnded(text)}</file>`;

const isHighSurrogate = (code: number) => code >= 0xd800 && code <= 0xdbff;

export const blockOf = (
  user: Found | undefined,
  project: ReadonlyArray<Found>,
): { readonly part: string | undefined; readonly cuts: ReadonlyArray<Cut> } => {
  let over = project.reduce((sum, { text }) => sum + text.length, 0) - projectBudget;
  const cuts: Array<Cut> = [];
  const shown = project.map(({ path, text }) => {
    if (over <= 0) return element(path, text);
    const end = Math.max(text.length - over, 0);
    const kept = isHighSurrogate(text.charCodeAt(end - 1)) ? end - 1 : end;
    const cut = text.length - kept;
    over -= cut;
    cuts.push({ path, kept, size: text.length });
    return element(path, `${lineEnded(text.slice(0, kept))}${truncated(cut)}`);
  });
  const files = [...(user === undefined ? [] : [element(user.path, user.text)]), ...shown];
  return { part: files.length === 0 ? undefined : [header, ...files].join("\n\n"), cuts };
};

export const throwaway: number = "a type error";
