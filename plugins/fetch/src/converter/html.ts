import { Readability } from "@mozilla/readability";
import { parseHTML } from "linkedom";
import TurndownService from "turndown";

const turndown = new TurndownService({
  headingStyle: "atx",
  codeBlockStyle: "fenced",
  bulletListMarker: "-",
}).remove(["script", "style", "noscript", "template"]);

// linkedom keeps the html, head and body tags where the source has them, and answers an empty body
// when they are not where the standard puts them, so every page gets the three anew.
const parsed = (source: string) => {
  const { document } = parseHTML(source);
  for (const tag of document.querySelectorAll("html, head, body")) {
    while (tag.firstChild !== null) tag.before(tag.firstChild);
    tag.remove();
  }
  const { document: page } = parseHTML("<html><head></head><body></body></html>");
  for (const node of document.childNodes) if (node !== document.doctype) page.body.append(node);
  for (const title of page.querySelectorAll("title:not(svg *)")) page.head.append(title);
  return page;
};

const resolved = (href: string, base: string) => URL.parse(href, base)?.href ?? href;

// HTML ignores a base address of these schemes, and one that is no URL.
const ignoredBases = new Set(["data:", "javascript:"]);

const baseOf = (document: Document, url: string) => {
  const base = URL.parse(document.querySelector("base[href]")?.getAttribute("href") ?? "", url);
  return base === null || ignoredBases.has(base.protocol) ? url : base.href;
};

const documentOf = (source: string, url: string) => {
  const document = parsed(source);
  const base = baseOf(document, url);
  for (const [selector, attribute] of [
    ["a[href]", "href"],
    ["img[src]", "src"],
  ] as const)
    for (const element of document.querySelectorAll(selector)) {
      const value = element.getAttribute(attribute) ?? "";
      if (!value.startsWith("#")) element.setAttribute(attribute, resolved(value, base));
    }
  // turndown fences a pre only when it starts with a code element.
  for (const pre of document.querySelectorAll("pre"))
    if (pre.firstChild?.nodeName !== "CODE") pre.innerHTML = `<code>${pre.innerHTML}</code>`;
  return document;
};

const sparse = 500;

export const markdownOf = (source: string, url: string) => {
  const document = documentOf(source, url);
  const scripted = document.querySelector("script") !== null;
  const title = document.title.trim();
  const article = new Readability(document).parse();
  const body = turndown.turndown(article?.content ?? documentOf(source, url).body.innerHTML).trim();
  const heading = (article?.title ?? title).trim();
  const note =
    scripted && body.length < sparse && body.length * 10 < source.length
      ? [
          `[only ${body.length} characters of text in ${source.length} of HTML: the page likely renders with JavaScript, which read does not run]`,
          "",
        ]
      : [];
  return [...note, ...(heading === "" ? [] : [`# ${heading}`, ""]), body].join("\n");
};
