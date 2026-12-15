import { editDescription, editGrammar } from "@oh-my-pi/pi-natives";

// pico/files/edit takes one file per call, so the text pi writes for a multi-file edit tool is
// changed to match.
const replaced = (text: string, changes: ReadonlyArray<readonly [string, string]>) =>
  changes.reduce((result, [from, to]) => {
    if (!result.includes(from)) throw new Error(`pi's edit text no longer contains ${from}`);
    return result.replace(from, to);
  }, text);

export const editText = replaced(editDescription("hashline"), [
  ["Each file: `[PATH#TAG]`, `TAG`", "One file per call: one `[PATH#TAG]` section, `TAG`"],
  ["`read`/`grep`", "`read`"],
  ["`REM` delete file;", "`REM` delete this patch's file;"],
  [
    "`…`, `..`, collapsed `N-M:` and out-of-window lines UNSEEN",
    "lines `read` has not shown are UNSEEN",
  ],
  ["\n[PLAN.md#3C4D]\nPUT >2:\n+- task\n", "\n"],
  [
    "Cross-file move: `CUT 1* @fn` in source, then `PUT <1 @fn` in destination section.",
    "Cross-file move: `CUT 1* @fn` in an edit of the source, then `PUT <1 @fn` in an edit of the destination.",
  ],
]);

export const editGrammarText = replaced(editGrammar("hashline") ?? "", [
  ["begin_patch file_patch+ end_patch", "begin_patch file_patch end_patch"],
]);
