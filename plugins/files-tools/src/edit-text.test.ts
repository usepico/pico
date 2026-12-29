import { editDescription, editGrammar } from "@oh-my-pi/pi-natives";
import { describe, expect, it } from "vitest";
import { FilesToolsApi } from "@usepico/files-tools/api";

// pico/files-tools/edit takes one file per call, so the text pi writes for a multi-file edit tool is
// changed to match.
const replaced = (text: string, changes: ReadonlyArray<readonly [string, string]>) =>
  changes.reduce((result, [from, to]) => {
    expect(result).toContain(from);
    return result.replace(from, to);
  }, text);

describe("pico/files-tools/edit's text", () => {
  it("is pi-natives' hashline edit description and grammar, changed for one file per call", () => {
    const edit = FilesToolsApi.actions.edit;
    expect(edit.description).toBe(
      replaced(editDescription("hashline"), [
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
      ]),
    );
    expect(edit.input.fields.input.ast.annotations?.description).toBe(
      `Patch text in this Lark grammar:\n${replaced(editGrammar("hashline") ?? "", [
        ["begin_patch file_patch+ end_patch", "begin_patch file_patch end_patch"],
      ])}`,
    );
  });
});
