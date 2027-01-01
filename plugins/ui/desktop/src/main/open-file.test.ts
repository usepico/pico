import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { openFile } from "@usepico/ui-desktop/open-file";

const dir = mkdtempSync(join(realpathSync(tmpdir()), "open-file-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const put = (name: string, content: string | Uint8Array = "x", mode = 0o644) => {
  const file = join(dir, name);
  mkdirSync(join(file, ".."), { recursive: true });
  writeFileSync(file, content);
  chmodSync(file, mode);
  return file;
};

// The system's side: it records what it is asked and answers openPath with each answer in turn.
const system = (answers: Array<string> = []) => {
  const opened: Array<string> = [];
  const shown: Array<string> = [];
  return {
    opened,
    shown,
    openPath: (path: string) => {
      opened.push(path);
      return Promise.resolve(answers.shift() ?? "");
    },
    showItemInFolder: (path: string) => void shown.push(path),
  };
};

const ask = async (path: unknown, platform: NodeJS.Platform = "linux", answers?: Array<string>) => {
  const sys = system(answers);
  const answer = await openFile(sys, platform)(path);
  return { answer: answer._tag, opened: sys.opened, shown: sys.shown, answered: answer };
};

describe("opening a file in the system's default app", () => {
  it("opens exactly the absolute path it was given, once, also with spaces, a #, %20, a quote and Chinese characters in the name", async () => {
    const pdf = put('a b/#1 %20 "q" 报告.pdf', "%PDF-1.7");
    expect(await ask(pdf)).toMatchObject({ answer: "Opened", opened: [pdf], shown: [] });
  });

  it("opens a file that a link leads to by the path of its target, and shows a link named like a document that leads to a script", async () => {
    const pdf = put("docs/report.pdf", "%PDF-1.7");
    symlinkSync(pdf, join(dir, "docs/link.pdf"));
    const script = put("docs/run.sh", "echo hi");
    symlinkSync(script, join(dir, "docs/report-2.pdf"));
    expect(await ask(join(dir, "docs/link.pdf"))).toMatchObject({
      answer: "Opened",
      opened: [pdf],
    });
    expect(await ask(join(dir, "docs/report-2.pdf"))).toMatchObject({
      answer: "ShownInFolder",
      opened: [],
      shown: [script],
    });
  });

  it("shows in its folder, and opens nothing, a file the system could run: a script, a program, a .command and, on Linux, a .desktop file", async () => {
    const asked = [
      [put("run.command", "echo hi"), "darwin"],
      [put("run.sh", "echo hi"), "linux"],
      [put("tool", "echo hi", 0o755), "darwin"],
      [put("tool2", "echo hi", 0o755), "linux"],
      [put("app.desktop", "[Desktop Entry]"), "linux"],
      [put("setup.AppImage", "x"), "linux"],
    ] as const;
    for (const [path, platform] of asked)
      expect(await ask(path, platform)).toMatchObject({
        answer: "ShownInFolder",
        opened: [],
        shown: [path],
      });
    expect(await ask(put("notes.md", "# hi"))).toMatchObject({ answer: "Opened" });
  });

  it("judges the file again on every ask, so one that became executable is shown", async () => {
    const file = put("later.txt", "x");
    expect((await ask(file)).answer).toBe("Opened");
    chmodSync(file, 0o755);
    expect((await ask(file)).answer).toBe("ShownInFolder");
  });

  it("judges Windows names without a Windows machine: a program, a batch file, a shortcut, a script and a name with no extension are shown, a document opens", async () => {
    for (const name of [
      "a.exe",
      "b.BAT",
      "c.lnk",
      "d.js",
      "e.ps1",
      "f.exe.",
      "g",
      ".h",
      "i.pdf .exe ",
    ])
      expect((await ask(put(`win/${name}`), "win32")).answer, name).toBe("ShownInFolder");
    for (const name of ["a.pdf", "b.md", "c.ts", "d.docx", "e.desktop"])
      expect((await ask(put(`win/${name}`), "win32")).answer, name).toBe("Opened");
    expect((await ask("C:\\w\\a.pdf:stream", "win32")).answered).toStrictEqual({
      _tag: "Failed",
      reason: "the path names a data stream",
    });
    expect((await ask("C:\\w\\a.pdf:stream", "linux")).answered).toStrictEqual({
      _tag: "Failed",
      reason: "the path is not absolute",
    });
  });

  it("keeps one table for each platform: a .js file opens on macOS and Linux, a .pkg only on Linux, a .desktop only there", async () => {
    const shownOn = async (name: string) => {
      const file = put(`tables/${name}`);
      return Promise.all(
        (["darwin", "linux", "win32"] as const).map(
          async (platform) => (await ask(file, platform)).answer === "ShownInFolder",
        ),
      );
    };
    const expected: Array<[string, Array<boolean>]> = [
      ["a.js", [false, false, true]],
      ["a.pkg", [true, false, false]],
      ["a.desktop", [false, true, false]],
      ["a.exe", [false, true, true]],
      ["a.webloc", [true, false, false]],
      ["a.PY", [true, true, true]],
      ["a.pdf", [false, false, false]],
      ["a.ws", [false, false, true]],
      ["a.website", [false, false, true]],
      ["a.kdelnk", [false, true, false]],
      ["a.iso", [true, false, true]],
      ["a.img", [true, false, true]],
      ["a.vhdx", [false, false, true]],
      ["a.toast", [true, false, false]],
      ["a.flatpak", [false, true, false]],
      ["a.afploc", [true, false, false]],
      ["a.dylib", [true, false, false]],
      ["a.rbw", [true, true, true]],
      ["a.udeb", [false, true, false]],
      ["a.mam", [false, false, true]],
      ["a.docm", [false, false, false]],
    ];
    expect(await Promise.all(expected.map(([name]) => shownOn(name)))).toStrictEqual(
      expected.map(([, shown]) => shown),
    );
  });

  it("shows a file whose first bytes make a system run it: a Windows program on Linux and a Finder alias on macOS, whatever its name", async () => {
    const program = put("data.bin", "MZ\x90\x00\x03");
    const alias = put("data.dat", "book\0\0\0\0mark\0\0\0\0");
    expect((await ask(program, "linux")).answer).toBe("ShownInFolder");
    expect((await ask(program, "darwin")).answer).toBe("Opened");
    expect((await ask(alias, "darwin")).answer).toBe("ShownInFolder");
    expect((await ask(alias, "linux")).answer).toBe("Opened");
    expect((await ask(put("empty.bin", ""), "linux")).answer).toBe("Opened");
  });

  it("fails with one reason for a path that is not absolute, a folder, a missing file and a program's folder", async () => {
    mkdirSync(join(dir, "Some.app"), { recursive: true });
    const reasons = [];
    for (const path of [
      undefined,
      42,
      "report.pdf",
      "~/report.pdf",
      dir,
      join(dir, "Some.app"),
      join(dir, "gone.pdf"),
    ])
      reasons.push((await ask(path)).answered);
    expect(reasons).toStrictEqual([
      { _tag: "Failed", reason: "the path is not absolute" },
      { _tag: "Failed", reason: "the path is not absolute" },
      { _tag: "Failed", reason: "the path is not absolute" },
      { _tag: "Failed", reason: "the path is not absolute" },
      { _tag: "Failed", reason: "it is not a file" },
      { _tag: "Failed", reason: "it is not a file" },
      { _tag: "Failed", reason: "it no longer exists" },
    ]);
  });

  it("fails when the system has no app for the file or cannot start it, and asks the system again at the next ask", async () => {
    const pdf = put("again.pdf", "%PDF-");
    const sys = system(["Failed to open path", ""]);
    const open = openFile(sys, "darwin");
    expect(await open(pdf)).toStrictEqual({
      _tag: "Failed",
      reason: "the system found no app for it, or could not start the app",
    });
    expect(await open(pdf)).toStrictEqual({ _tag: "Opened" });
    const throwing = openFile({ ...sys, openPath: () => Promise.reject(new Error("x")) }, "darwin");
    expect((await throwing(pdf))._tag).toBe("Failed");
  });
});
