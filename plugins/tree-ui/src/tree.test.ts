import { describe, expect, it } from "@effect/vitest";
import { type Node, treeOf } from "@usepico/tree-ui/tree";

const node = (label: string, ...children: ReadonlyArray<Node>): Node => ({
  label,
  children,
});

const trees: ReadonlyArray<readonly [string, string, ReadonlyArray<Node>]> = [
  [
    "tree command output with a root, no-break spaces and the summary line",
    [
      ".",
      "├── apps",
      "│\u00a0\u00a0 ├── daemon",
      "│\u00a0\u00a0 │\u00a0\u00a0 └── main.ts",
      "│\u00a0\u00a0 └── mobile",
      "└── README.md",
      "",
      "3 directories, 2 files",
    ].join("\n"),
    [node(".", node("apps", node("daemon", node("main.ts")), node("mobile")), node("README.md"))],
  ],
  [
    "box drawing without a root line keeps every top branch",
    ["├── src/", "│   └── index.ts  # entry", "└── package.json"].join("\n"),
    [node("src/", node("index.ts  # entry")), node("package.json")],
  ],
  [
    "a root named like the summary line stays a root",
    ["3 files", "├── a.txt", "└── b.txt"].join("\n"),
    [node("3 files", node("a.txt"), node("b.txt"))],
  ],
  [
    "ASCII tree output",
    ["root", "|-- a", "|   `-- b", "`-- c"].join("\n"),
    [node("root", node("a", node("b")), node("c"))],
  ],
  [
    "box drawing with narrow indents still nests by column",
    ["pkg", "├─ a", "│  └─ b", "│     └─ c", "└─ d"].join("\n"),
    [node("pkg", node("a", node("b", node("c"))), node("d"))],
  ],
  [
    "tree command output of an empty directory, its root and the summary line",
    [".", "", "0 directories, 0 files"].join("\n"),
    [node(".")],
  ],
  ["tree -d output of an empty directory", [".", "", "0 directories"].join("\n"), [node(".")]],
  [
    "a nested list three levels deep",
    ["- Daemon", "  - parse", "    - lex", "- Clients"].join("\n"),
    [node("Daemon", node("parse", node("lex"))), node("Clients")],
  ],
  [
    "an ordered list, a loose list and other bullets",
    ["1. one", "", "2. two", "   * inner", "   + other"].join("\n"),
    [node("one"), node("two", node("inner"), node("other"))],
  ],
  [
    "a list indented with a tab and with spaces, a tab reaching the next column of four",
    ["- root", "\t- child", "  - sibling"].join("\n"),
    [node("root", node("child"), node("sibling"))],
  ],
  [
    "box drawing indented with a tab and with spaces, a tab reaching the next column of four",
    ["root", "├── a", "│\t├── b", "│   └── c"].join("\n"),
    [node("root", node("a", node("b"), node("c")))],
  ],
];

const notTrees: ReadonlyArray<readonly [string, string]> = [
  ["prose", "this is not a tree\njust two lines"],
  ["a list followed by a paragraph", "- a\n- b\n\nthen prose"],
  ["a task list", "- [x] deploy\n- [ ] verify"],
  ["box drawing with a stray indented line", "root\n├── a\n   stray\n└── b"],
  ["box drawing with an empty branch name", "root\n├── \n└── b"],
  ["roots without any branch", "a\nb"],
  ["prose with a line like the summary before its end", "release notes\n0 files\nnot tree output"],
  ["two roots and the summary of an empty directory", "a\nb\n\n0 directories, 0 files"],
  ["a root and the summary of a directory that is not empty", "notes\n\n3 directories, 2 files"],
  ["nothing", ""],
];

describe("treeOf", () => {
  for (const [name, body, nodes] of trees)
    it(`draws ${name}`, () => {
      expect(treeOf(body)).toStrictEqual(nodes);
    });

  for (const [name, body] of notTrees)
    it(`draws no tree from ${name}`, () => {
      expect(treeOf(body)).toBeUndefined();
    });
});
