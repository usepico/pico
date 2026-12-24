// linkedom types its nodes with the DOM types of a browser, which this repo does not load.
export interface HtmlElement {
  readonly nodeType: 1;
  readonly localName: string;
  readonly innerHTML: string;
  readonly childNodes: Iterable<HtmlNode>;
  readonly getAttribute: (name: string) => string | null;
  readonly closest: (selector: string) => HtmlElement | null;
}
type HtmlNode =
  | HtmlElement
  | { readonly nodeType: 3; readonly data: string }
  | { readonly nodeType: 8 };

// Elements whose text a reader does not see, or that hold controls or what surrounds the content.
const unread = new Set([
  "button",
  "dialog",
  "nav",
  "aside",
  "noscript",
  "script",
  "select",
  "style",
  "svg",
  "template",
  "textarea",
]);

const furnitureRoles = new Set([
  "alertdialog",
  "banner",
  "complementary",
  "contentinfo",
  "dialog",
  "menu",
  "navigation",
  "search",
]);

const isHidden = (element: HtmlElement) =>
  element.getAttribute("hidden") !== null ||
  element.getAttribute("aria-hidden") === "true" ||
  /display\s*:\s*none|visibility\s*:\s*hidden/iu.test(element.getAttribute("style") ?? "");

// The header and footer of an article or a section are part of it, those of the page are not.
const isOfPage = (element: HtmlElement) =>
  (element.localName === "header" || element.localName === "footer") &&
  element.closest("article, main, section, [role=main]") === null;

const isFurniture = (element: HtmlElement) =>
  unread.has(element.localName) ||
  furnitureRoles.has(element.getAttribute("role") ?? "") ||
  isHidden(element) ||
  isOfPage(element);

const textsUnder = (root: HtmlElement, isSkipped: (element: HtmlElement) => boolean) => {
  const texts: Array<string> = [];
  const nodes: Array<HtmlNode> = [root];
  for (let node = nodes.pop(); node !== undefined; node = nodes.pop()) {
    if (node.nodeType === 3) texts.push(node.data);
    if (node.nodeType !== 1 || node.localName === "a" || isSkipped(node)) continue;
    for (const child of node.childNodes) nodes.push(child);
  }
  return texts;
};

const wordsOf = (text: string) => text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];

// In columns, so that a Chinese or Japanese character, which says more than a letter, counts as two.
const lengthOf = (words: ReadonlyArray<string>) => Bun.stringWidth(words.join(""));

// Shorter texts are mostly dates, names and labels.
const shortest = 20;

// The texts of the page, each as its words, without links and without what surrounds its content.
export const textsOf = (body: HtmlElement) => textsUnder(body, isFurniture).map(wordsOf);

// The share of those texts whose words neither the title nor the article has.
export const shareLeftOut = (
  texts: ReadonlyArray<ReadonlyArray<string>>,
  title: string,
  article: HtmlElement,
) => {
  const kept = new Map<string, number>();
  for (const text of [title, ...textsUnder(article, () => false)])
    for (const word of wordsOf(text)) kept.set(word, (kept.get(word) ?? 0) + 1);
  let all = 0;
  let left = 0;
  for (const words of texts) {
    const length = lengthOf(words);
    all += length;
    if (length < shortest) continue;
    left += lengthOf(
      words.filter((word) => {
        const count = kept.get(word) ?? 0;
        kept.set(word, count - 1);
        return count <= 0;
      }),
    );
  }
  return all === 0 ? 0 : left / all;
};
