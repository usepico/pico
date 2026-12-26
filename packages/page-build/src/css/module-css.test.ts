import * as Result from "effect/Result";
import { describe, expect, it } from "vitest";
import { compileModuleCss } from "@usepico/page-build/css";

const plugin = "@acme/styled-ui";
const file = "src/x.module.css";

const compiled = (source: string, at = file, by = plugin) => {
  const result = compileModuleCss(by, at, source);
  if (Result.isFailure(result)) throw new Error(result.failure.join("\n"));
  return result.success;
};

const problems = (source: string) => {
  const result = compileModuleCss(plugin, file, source);
  return Result.isFailure(result) ? result.failure.join("\n") : "";
};

const rejected: ReadonlyArray<readonly [string, string, ReadonlyArray<string>]> = [
  [
    "an element-only selector",
    "div { color: var(--foreground); }",
    [":1:1:", `"div" has no class`],
  ],
  ["the universal selector", "* { color: var(--foreground); }", [`"*" has no class`]],
  [
    "a class only inside :not()",
    ":not(.a) { color: var(--foreground); }",
    [`":not(.a)" has no class`],
  ],
  ["a class only inside :is()", ":is(.a, div) { color: var(--foreground); }", [`has no class`]],
  ["a bare & outside a rule", "& { color: var(--foreground); }", [`"&" has no class`]],
  [
    "a sibling element after a class",
    ".a + div { color: var(--foreground); }",
    [`".a + div" ends after "+" on an element with no class`],
  ],
  [
    "a later sibling element after a class",
    ".a ~ div::before { color: var(--foreground); }",
    [`".a ~ div::before" ends after "~"`],
  ],
  [
    "a sibling element after an element inside a class",
    ".a span + p { color: var(--foreground); }",
    [`".a span + p" ends after "+"`],
  ],
  [
    "a nested sibling after &",
    ".a {\n  & + div { color: var(--foreground); }\n}",
    [`src/x.module.css:2:3: the selector "& + div" ends after "+"`],
  ],
  [
    "a nested sibling with an implicit &",
    ".a { + div { color: var(--foreground); } }",
    [`"& + div" ends after "+"`],
  ],
  [
    "a nested later sibling under an element",
    ".a span { & ~ p { color: var(--foreground); } }",
    [`"& ~ p" ends after "~"`],
  ],
  [
    "a class named __proto__",
    ".__proto__ { color: var(--foreground); }",
    ["uses the class .__proto__", "rename it"],
  ],
  [
    "__proto__ inside :not()",
    ".a:not(.__proto__) { color: var(--foreground); }",
    ["uses the class .__proto__"],
  ],
  [
    "@keyframes named __proto__",
    "@keyframes __proto__ { from { opacity: 0; } }",
    ["@keyframes __proto__", "rename it"],
  ],
  [":root", ":root { --x: var(--foreground); }", [`":root" uses :root`]],
  [":root beside a class", ":root .a { color: var(--foreground); }", [`uses :root`]],
  ["html", "html .a { color: var(--foreground); }", [`"html .a" uses html`]],
  ["body", "body .a { color: var(--foreground); }", [`uses body`]],
  [":global()", ".a :global(.b) { color: var(--foreground); }", [`uses :global()`]],
  [":global() in :is()", ".a:is(:global(.b)) { color: var(--foreground); }", [`uses :global()`]],
  [
    "@import",
    `@import "./y.module.css";\n.a { color: var(--foreground); }`,
    [":1:1: @import is not allowed"],
  ],
  [
    "url()",
    ".a {\n  background: url(x.png);\n}",
    ["src/x.module.css:2:15: url(x.png)", "ships no assets"],
  ],
  ["url() in a custom property", ".a { --bg: url(x.png); }", ["url(x.png)", "ships no assets"]],
  ["image-set()", `.a { background: image-set("x.png" 1x); }`, ["image-set()", "ships no assets"]],
  [
    "uppercase IMAGE-SET() in a custom property",
    `.a { --image: IMAGE-SET("https://example.test/p.png" 1x); }`,
    ["image-set()", "ships no assets"],
  ],
  [
    "uppercase URL() of a string in a custom property",
    `.a { --i: URL("x.png"); }`,
    ["url()", "ships no assets"],
  ],
  [
    "uppercase SRC() in a custom property",
    `.a { --i: SRC("x.png"); }`,
    ["src()", "ships no assets"],
  ],
  [
    "a hex color",
    "\n.a {\n  color: #ff0000;\n}",
    ["src/x.module.css:2:1: the color #ff0000 is a literal", "var(--foreground)"],
  ],
  [
    "a short hex color in a custom property",
    ".a { --x: #fff; }",
    ["the color #ffffff is a literal"],
  ],
  ["rgb()", ".a { color: rgb(255 0 0); }", ["the color #ff0000 is a literal"]],
  [
    "a see-through color that is not transparent",
    ".a { --x: #ff000000; }",
    ["the color #ff000000 is a literal"],
  ],
  ["a see-through oklch()", ".a { color: oklch(0 0 0 / 0); }", ["the color oklch(…) is a literal"]],
  [
    "relative color syntax that makes a see-through literal opaque",
    ".a { --x: var(--primary); color: rgb(from var(--x) r g b / 1); }",
    ["the color function rgb() builds a color from channels"],
  ],
  [
    "relative color syntax with literal channels",
    ".a { color: rgb(from var(--x) 255 0 0); }",
    ["the color function rgb() builds a color from channels"],
  ],
  [
    "relative color syntax in oklch()",
    ".a { color: oklch(from var(--primary) l c h); }",
    ["the color function oklch() builds a color from channels"],
  ],
  [
    "relative color syntax passed in through a local variable",
    ".a { --args: from var(--primary) r g b / 1; color: rgb(var(--args)); }",
    ["the color function rgb() builds a color from channels"],
  ],
  [
    "a color function with a variable and literal channels",
    ".a { color: rgb(var(--r) 255 0); }",
    ["the color function rgb() builds a color from channels"],
  ],
  [
    "a literal channel inside calc()",
    ".a { color: rgb(calc(255) var(--g) var(--b)); }",
    ["the color function rgb() builds a color from channels"],
  ],
  [
    "a color function whose channels are all variables",
    ".a { color: rgb(var(--r) var(--g) var(--b)); }",
    ["the color function rgb() builds a color from channels"],
  ],
  [
    "hsl() whose channels are all variables, in a custom property",
    ".a { --x: hsl(var(--h) var(--s) var(--l)); }",
    ["the color function hsl() builds a color from channels"],
  ],
  [
    "literal channels with a variable alpha",
    ".a { color: rgb(255 0 0 / var(--alpha)); }",
    ["the color function rgb() builds a color from channels"],
  ],
  [
    "literal channels with a variable alpha inside color-mix()",
    ".a { --x: color-mix(in srgb, hsl(120 50% 50% / var(--alpha)), transparent); }",
    ["the color function hsl() builds a color from channels"],
  ],
  [
    "light-dark() of variables",
    ".a { color: light-dark(var(--a), var(--b)); }",
    ["the color function light-dark() builds a color from channels"],
  ],
  [
    "a variable color function inside color-mix()",
    ".a { color: color-mix(in srgb, hsl(var(--h) 50% 50%), transparent); }",
    ["the color function hsl() builds a color from channels"],
  ],
  [
    "color-mix() with a number that is not a percentage",
    ".a { color: color-mix(in srgb, var(--primary) calc(40%), transparent); }",
    ["color-mix() may mix only theme variables"],
  ],
  [
    "a literal fallback in var()",
    ".a { color: var(--accent, #f00); }",
    ["the color #ff0000 is a literal"],
  ],
  ["rgba() with alpha", ".a { color: rgba(0, 0, 0, 0.5); }", ["the color #00000080 is a literal"]],
  ["hsl()", ".a { color: hsl(120 100% 50%); }", ["the color #00ff00 is a literal"]],
  ["oklch()", ".a { color: oklch(0.6 0.2 30); }", ["the color oklch(…) is a literal"]],
  ["a named color", ".a { border: 1px solid red; }", ["the color #ff0000 is a literal"]],
  [
    "a named color beside a var",
    ".a { border: var(--w) solid red; }",
    ["the color red is a literal"],
  ],
  [
    "a named color in a custom property",
    ".a { --x: rebeccapurple; }",
    ["the color rebeccapurple is a literal"],
  ],
  ["a system color", ".a { color: Canvas; }", ["the color canvas is a literal"]],
  [
    "color-mix() with a literal",
    ".a { color: color-mix(in srgb, var(--primary), white); }",
    ["the color white is a literal"],
  ],
  [
    "light-dark() with literals",
    ".a { color: light-dark(#fff, var(--foreground)); }",
    ["is a literal"],
  ],
  ...(
    [
      ["a WebKit link color", ".a { color: -webkit-link; }", "-webkit-link"],
      [
        "a WebKit focus ring color",
        ".a { outline-color: -webkit-focus-ring-color; }",
        "-webkit-focus-ring-color",
      ],
      ["an Apple system color", ".a { color: -apple-system-blue; }", "-apple-system-blue"],
      ["a vendor color in a custom property", ".a { --x: -webkit-link; }", "-webkit-link"],
      ["a Gecko color in a custom property", ".a { --x: -moz-buttontext; }", "-moz-buttontext"],
      ["a deprecated system color in a custom property", ".a { --c: ThreeDFace; }", "ThreeDFace"],
      ["InfoBackground in a custom property", ".a { --c: InfoBackground; }", "InfoBackground"],
      ["Window in a custom property", ".a { --c: Window; }", "Window"],
      ["ButtonHighlight in a custom property", ".a { --c: ButtonHighlight; }", "ButtonHighlight"],
      ["ActiveBorder in a custom property", ".a { --c: ActiveBorder; }", "ActiveBorder"],
    ] as const
  ).map(([name, source, color]) => [name, source, [`the color ${color} is a literal`]] as const),
  [
    "attr() with type()",
    ".a { color: attr(data-c type(<color>)); }",
    ["attr() with type() reads a value such as a color from the page"],
  ],
  [
    "composes from another file",
    `.a { composes: b from "./y.module.css"; color: var(--foreground); }`,
    ["src/x.module.css:1:15: composes b from ./y.module.css"],
  ],
  [
    "composes from global",
    `.a {\n  color: var(--foreground);\n  composes: b from global;\n}`,
    ["src/x.module.css:3:12: composes b from global"],
  ],
  ...(
    [
      ["@property", `@property --x { syntax: "*"; inherits: false; }`],
      ["@font-face", "@font-face { font-family: x; }"],
      ["@layer", "@layer base { .a { color: var(--foreground); } }"],
      ["@layer", "@layer base;"],
      ["@namespace", "@namespace svg url(http://www.w3.org/2000/svg);"],
      ["@page", "@page { margin: 0; }"],
      ["@counter-style", "@counter-style x { system: cyclic; symbols: a; }"],
      ["@scope", "@scope (.a) { .b { color: var(--foreground); } }"],
      ["@font-feature-values", "@font-feature-values x { @swash { a: 1; } }"],
      ["@view-transition", "@view-transition { navigation: auto; }"],
      ["@foo", "@foo bar;"],
    ] as const
  ).map(
    ([rule, source]) =>
      [
        `${rule} (${source.slice(0, 20)})`,
        source,
        [`${rule} is not allowed in plugin CSS`],
      ] as const,
  ),
  [
    "a literal color in an @supports condition",
    "@supports (color: #f00) { .a { color: var(--foreground); } }",
    [":1:1:", "in @supports (color: #f00): the color #ff0000 is a literal"],
  ],
  [
    "a named color in an @supports condition inside not and or",
    "@supports not ((display: grid) or (--tint: red)) { .a { color: var(--foreground); } }",
    [":1:1:", "in @supports (--tint: red): the color red is a literal"],
  ],
  [
    "url() in an @supports condition",
    "@media (min-width: 1px) { @supports (background: url(https://example.test/a)) { .a { color: var(--foreground); } } }",
    [
      ":1:27:",
      "in @supports (background: url(https://example.test/a)): url(https://example.test/a): a UI bundle ships no assets",
    ],
  ],
];

describe("compileModuleCss", () => {
  it("scopes each class to the plugin and the file as <plugin>__<hash>_<class>, and keeps the CSS that reads them", () => {
    const { classes, code } = compiled(
      ".row:hover { background: var(--muted); }\n@media (max-width: 640px) { .cards { display: grid; } }",
    );
    expect(classes).toStrictEqual({
      row: expect.stringMatching(/^acme_styled-ui__[0-9a-f]{16}_row$/u),
      cards: expect.stringMatching(/^acme_styled-ui__[0-9a-f]{16}_cards$/u),
    });
    expect(code).toBe(
      `.${classes["row"]}:hover{background:var(--muted)}@media (width<=640px){.${classes["cards"]}{display:grid}}`,
    );
  });

  it("lists the classes by name, so the same CSS always gives the same module", () => {
    const names = ["row", "alert", "tree", "heading", "note", "cwd"];
    const source = names.map((name) => `.${name} { color: var(--primary); }`).join("\n");
    expect(Object.keys(compiled(source).classes)).toEqual(names.toSorted());
  });

  it("gives the same class another name in another file of the plugin and in the same file of another plugin, also one whose name makes the same prefix", () => {
    const source = ".title { color: var(--primary); }";
    const names = [
      compiled(source).classes["title"],
      compiled(source, "src/y.module.css").classes["title"],
      compiled(source, file, "@acme/other-ui").classes["title"],
      compiled(source, file, "@acme/styled.ui").classes["title"],
      compiled(source, file, "@acme/styled_ui").classes["title"],
    ];
    expect(new Set(names).size).toBe(5);
  });

  it("exports both scoped classes for a composes of a class in the same file", () => {
    const { classes } = compiled(
      ".base { padding: 4px; }\n.row { composes: base; color: var(--foreground); }",
    );
    expect(classes["row"]).toBe(`${classes["row"]?.split(" ")[0]} ${classes["base"]}`);
  });

  it("builds CSS that reads only theme variables and uses the allowed at-rules", () => {
    const { code } = compiled(
      [
        ".a { color: var(--foreground); background: color-mix(in oklab, var(--primary) 50%, transparent); border-color: currentColor; outline-color: inherit; --tint: var(--primary); transition: opacity 120ms; }",
        ".a:focus-visible, .a:hover > span, .b .a, div.a { color: var(--primary); }",
        ".a { & span { color: var(--muted); } }",
        ".a > li, .a span, .a + .b, .a:has(+ div), div + .a, .a ~ div .b { color: var(--foreground); }",
        ".a { color: transparent; background: #00000000; }",
        ".a { transition: background var(--d); will-change: background; content: attr(data-label); }",
        ".a { color: color-mix(in oklab, var(--a) 40%, transparent); background: color-mix(in oklab, color-mix(in srgb, var(--primary), currentColor) var(--mix), transparent); }",
        "@media (max-width: 600px) { .a { display: none; } }",
        ".box { container-type: inline-size; }",
        "@container (min-width: 300px) { .a { display: grid; } }",
        "@supports (display: grid) and (color: color-mix(in oklab, var(--primary) 50%, transparent)) and (not (color: currentColor)) { .a { display: grid; } }",
        "@keyframes spin { from { opacity: 0; } to { opacity: 1; } }",
        ".a { animation: spin 1s; }",
        "@starting-style { .a { opacity: 0; } }",
      ].join("\n"),
    );
    expect(code).toMatch(/@keyframes acme_styled-ui__\w+_spin\{/u);
    expect(code).toMatch(/animation:1s acme_styled-ui__\w+_spin/u);
  });

  it.each(rejected)(
    "refuses CSS with %s, naming the file, the line and the rule",
    (_, source, expected) => {
      const found = problems(source);
      expect(found).toContain(`${file}:`);
      for (const each of expected) expect(found).toContain(each);
    },
  );
});
