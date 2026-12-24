import { Readability } from "@mozilla/readability";
import { parseHTML } from "linkedom";
import TurndownService from "turndown";

const turndown = new TurndownService({
  headingStyle: "atx",
  codeBlockStyle: "fenced",
  bulletListMarker: "-",
}).remove(["script", "style", "noscript", "template"]);

const structure = /<!doctype[^>]*>|<\/?(?:html|head|body)(?:\s[^>]*)?>/giu;

// linkedom adds none of the html, head and body tags that HTML lets a page leave out, and then finds
// no text in it.
const parsed = (source: string) => {
  const { document } = parseHTML(source);
  if (document.querySelector("html > body") !== null) return document;
  const whole = parseHTML(
    `<html><head></head><body>${source.replace(structure, "")}</body></html>`,
  ).document;
  const title = whole.querySelector("body > title");
  if (title !== null) whole.head.append(title);
  return whole;
};

const resolved = (href: string, base: string) => URL.parse(href, base)?.href ?? href;

const documentOf = (source: string, url: string) => {
  const document = parsed(source);
  const base = resolved(document.querySelector("base[href]")?.getAttribute("href") ?? "", url);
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
