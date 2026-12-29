import { Readability } from "@mozilla/readability";
import { parseHTML } from "linkedom";
import TurndownService from "turndown";
import { blocksOf, type HtmlElement, shareLeftOut } from "./left-out.ts";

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

// The data of an image inside the page is no text to read; markitdown cuts it the same way.
const resolved = (href: string, base: string) =>
  (URL.parse(href, base)?.href ?? href).replace(/^(data:[^,]*),.*/su, "$1...");

// HTML ignores a base address of these schemes, and one that is no URL.
const ignoredBases = new Set(["data:", "javascript:"]);

const baseOf = (href: string, url: string) => {
  const base = URL.parse(href, url);
  return base === null || ignoredBases.has(base.protocol) ? url : base.href;
};

const documentOf = (source: string, url: string) => {
  const document = parsed(source);
  const base = baseOf(document.querySelector("base[href]")?.getAttribute("href") ?? "", url);
  // Readability resolves links against a base element, also one that HTML ignores.
  for (const element of document.querySelectorAll("base")) element.remove();
  // turndown fences a pre only when it starts with a code element.
  for (const pre of document.querySelectorAll("pre"))
    if (pre.firstChild?.nodeName !== "CODE") pre.innerHTML = `<code>${pre.innerHTML}</code>`;
  // After Readability, which gives an image that the page loads late its address.
  const markdownIn = (root: HtmlElement) => {
    for (const [selector, attribute] of [
      ["a[href]", "href"],
      ["img[src]", "src"],
    ] as const)
      for (const element of root.querySelectorAll(selector)) {
        const value = element.getAttribute(attribute) ?? "";
        if (!value.startsWith("#") || base !== url)
          element.setAttribute(attribute, resolved(value, base));
      }
    return turndown.turndown(root.innerHTML).trim();
  };
  return { document, markdownIn };
};

const sparse = 500;

// Measured on public pages: documentation loses up to 2.7% to page furniture, threads that lose
// posts 5.2% or more.
const negligible = 0.035;

export interface Converted {
  readonly main: string;
  readonly whole?: { readonly text: string; readonly keptPercent: number };
}

export const markdownOf = (source: string, url: string): Converted => {
  const { document, markdownIn } = documentOf(source, url);
  const scripted = document.querySelector("script") !== null;
  const title = document.title.trim();
  // Before Readability, which takes the document apart.
  const blocks = blocksOf(document.body);
  const article = new Readability<HtmlElement>(document, {
    serializer: (node) => node as HtmlElement,
  }).parse();
  const content = article?.content ?? undefined;
  const wholeBody = () => {
    const whole = documentOf(source, url);
    return whole.markdownIn(whole.document.body);
  };
  const body = content === undefined ? wholeBody() : markdownIn(content);
  const titled = (heading: string, text: string) =>
    [...(heading === "" ? [] : [`# ${heading}`, ""]), text].join("\n");
  const main = titled((article?.title ?? title).trim(), body);
  const left = content === undefined ? 0 : shareLeftOut(blocks, article?.title ?? "", content);
  if (left > negligible)
    return {
      main,
      whole: { text: titled(title, wholeBody()), keptPercent: Math.round(100 * (1 - left)) },
    };
  if (scripted && body.length < sparse && body.length * 10 < source.length)
    return {
      main: `[only ${body.length} characters of text in ${source.length} of HTML: the page likely renders with JavaScript, which read does not run]\n\n${main}`,
    };
  return { main };
};
