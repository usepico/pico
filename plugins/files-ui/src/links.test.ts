import { describe, expect, it } from "vitest";
import filesUi from "@usepico/files-ui/ui";

const claimPaths = filesUi.hooks.find(({ hook }) => hook === "pico/ui/links") as {
  readonly stage: string;
  readonly run: (link: unknown) => {
    readonly target: { readonly props: unknown } | null;
  };
};

const pathOf = (href: string, base: string | null) =>
  claimPaths.run({ href, base, target: null }).target?.props;

const base = "/tmp/w";

const named: ReadonlyArray<readonly [string, string | null, unknown]> = [
  ["src/app.ts:12", base, { path: "/tmp/w/src/app.ts", line: { from: 12, to: 12 } }],
  ["src/app.ts:62-72", base, { path: "/tmp/w/src/app.ts", line: { from: 62, to: 72 } }],
  ["~/notes.md", base, { path: "~/notes.md" }],
  ["~/notes.md", null, { path: "~/notes.md" }],
  ["/tmp/w/a.txt", null, { path: "/tmp/w/a.txt" }],
  ["src", base, { path: "/tmp/w/src" }],
  ["src/", base, { path: "/tmp/w/src" }],
  ["my%20file.md", base, { path: "/tmp/w/my file.md" }],
  ["app.ts:12", base, { path: "/tmp/w/app.ts", line: { from: 12, to: 12 } }],
  ["./a/../b.md", base, { path: "/tmp/w/b.md" }],
  ["../x.md", base, { path: "/tmp/x.md" }],
  ["a.md#part", base, { path: "/tmp/w/a.md" }],
  ["a%3A12", base, { path: "/tmp/w/a:12" }],
  ["bad%zz.md", base, { path: "/tmp/w/bad%zz.md" }],
  ["a.md:0", base, { path: "/tmp/w/a.md" }],
  ["a.md:9-3", base, { path: "/tmp/w/a.md" }],
  ["src/app.ts:12:5", base, { path: "/tmp/w/src/app.ts", line: { from: 12, to: 12 } }],
  ["app.ts:12:5", base, { path: "/tmp/w/app.ts", line: { from: 12, to: 12 } }],
  ["src/app.ts:62-72:3", base, { path: "/tmp/w/src/app.ts", line: { from: 62, to: 72 } }],
  ["Makefile:12", base, { path: "/tmp/w/Makefile", line: { from: 12, to: 12 } }],
  ["~/../x", base, { path: "~/../x" }],
  ["~/a/../../x", base, { path: "~/../x" }],
  ["~/../../x", base, { path: "~/../../x" }],
  ["~/a/..", base, { path: "~" }],
  ["/../x", base, { path: "/x" }],
  ["acme:42", base, { path: "/tmp/w/acme", line: { from: 42, to: 42 } }],
];

const unnamed: ReadonlyArray<readonly [string, string | null]> = [
  ["src/app.ts", null],
  ["#part", base],
  ["", base],
  ["https://example.com/a", base],
  ["vscode://file/a.ts:1", base],
  ["file:///tmp/a", base],
  ["tel:+1", base],
  ["tel:1234", base],
  ["sms:123", base],
  ["TEL:1234", base],
  ["//host/a", base],
];

describe("the path a link names", () => {
  it("reads a path, its line suffix, ~/, escapes and a base, and leaves a malformed escape as it is", () => {
    expect(named.map(([href, folder]) => pathOf(href, folder))).toStrictEqual(
      named.map(([, , expected]) => expected),
    );
  });

  it("names no path for a relative path without a base, a bare fragment, another scheme or a leading //", () => {
    expect(unnamed.map(([href, folder]) => pathOf(href, folder))).toStrictEqual(
      unnamed.map(() => undefined),
    );
  });
});

describe("the handler of the links hook", () => {
  it("names the line as the place a click goes to, and no place for a link without a line", () => {
    const at = (href: string) => claimPaths.run({ href, base, target: null }).target;
    expect(at("src/app.ts:62-72")).toMatchObject({ at: { line: { from: 62, to: 72 } } });
    expect(at("src/app.ts")).not.toHaveProperty("at");
  });

  it("claims a path for the file page in the final stage, and leaves a link another plugin claimed with that plugin", () => {
    expect(claimPaths.stage).toBe("final");
    expect(claimPaths.run({ href: "src/app.ts:12", base, target: null })).toStrictEqual({
      href: "src/app.ts:12",
      base,
      target: {
        feature: "pico/files-ui/file-page",
        props: { path: "/tmp/w/src/app.ts", line: { from: 12, to: 12 } },
        at: { line: { from: 12, to: 12 } },
      },
    });
    const claimed = {
      href: "acme:42",
      base,
      target: { feature: "acme/x/page", props: {} },
    };
    expect(claimPaths.run(claimed)).toStrictEqual(claimed);
  });
});
