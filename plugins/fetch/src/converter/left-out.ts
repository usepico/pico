// linkedom types its nodes with the DOM types of a browser, which this repo does not load.
export interface HtmlElement {
  readonly nodeType: 1;
  readonly localName: string;
  readonly innerHTML: string;
  readonly childNodes: Iterable<HtmlNode>;
  readonly getAttribute: (name: string) => string | null;
  readonly setAttribute: (name: string, value: string) => void;
  readonly querySelectorAll: (selector: string) => Iterable<HtmlElement>;
  readonly closest: (selector: string) => HtmlElement | null;
}
type HtmlNode =
  | HtmlElement
  | { readonly nodeType: 3; readonly data: string }
  | { readonly nodeType: 8 };

// Every other element, known or not, is part of the line it stands in.
const blockElements = new Set(
  "address article aside blockquote body caption center dd details dialog div dl dt fieldset figcaption figure footer form h1 h2 h3 h4 h5 h6 header hgroup hr legend li main menu nav ol p pre search section summary table tbody td tfoot th thead tr ul".split(
    " ",
  ),
);

// Elements and roles whose text a reader does not see, or that hold controls or navigation.
const unread = new Set(
  "alertdialog button dialog menu nav navigation noscript script search select style svg template textarea".split(
    " ",
  ),
);

const isUnread = (element: HtmlElement) =>
  unread.has(element.localName) ||
  unread.has(element.getAttribute("role") ?? "") ||
  element.getAttribute("hidden") !== null ||
  element.getAttribute("aria-hidden") === "true" ||
  /display\s*:\s*none|visibility\s*:\s*hidden/iu.test(element.getAttribute("style") ?? "");

const surroundings = new Set("aside banner complementary contentinfo footer header".split(" "));

// In an article or a section these are part of it, elsewhere they surround the content of the page.
const isAroundContent = (element: HtmlElement) =>
  (surroundings.has(element.localName) || surroundings.has(element.getAttribute("role") ?? "")) &&
  element.closest("article, main, section, [role=main]") === null;

interface Block {
  readonly text: string;
  readonly unlinked: string;
}

// The text each block element holds between the blocks inside it.
const blocksUnder = (root: HtmlElement, isSkipped: (element: HtmlElement) => boolean) => {
  const blocks: Array<Block> = [];
  let text = "";
  let unlinked = "";
  const end = () => {
    if (text !== "") blocks.push({ text, unlinked });
    text = "";
    unlinked = "";
  };
  const rest: Array<"end" | { readonly node: HtmlNode; readonly linked: boolean }> = [
    { node: root, linked: false },
  ];
  for (let next = rest.pop(); next !== undefined; next = rest.pop()) {
    if (next === "end") {
      end();
      continue;
    }
    const { node, linked } = next;
    if (node.nodeType === 3) {
      text += node.data;
      if (!linked) unlinked += node.data;
    }
    if (node.nodeType !== 1 || isSkipped(node)) continue;
    if (blockElements.has(node.localName)) {
      end();
      rest.push("end");
    }
    for (const child of [...node.childNodes].reverse())
      rest.push({ node: child, linked: linked || node.localName === "a" });
  }
  end();
  return blocks;
};

const bare = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");

// In columns, so that a Chinese or Japanese character, which says more than a letter, counts as two.
const lengthOf = (text: string) => Bun.stringWidth(bare(text));

// Shorter texts are mostly dates, names and labels, unless they end as a sentence does.
const shortest = 20;

const isSubstantial = ({ text, unlinked }: Block) =>
  lengthOf(unlinked) >= shortest || /\p{Sentence_Terminal}[\p{Pe}\p{Pf}\p{Pi}"'\s]*$/u.test(text);

export const blocksOf = (body: HtmlElement) =>
  blocksUnder(body, (element) => isUnread(element) || isAroundContent(element));

// The share of those blocks, by length, that neither the title nor the article has.
export const shareLeftOut = (blocks: ReadonlyArray<Block>, title: string, article: HtmlElement) => {
  const texts = [bare(title), ...blocksUnder(article, isUnread).map(({ text }) => bare(text))];
  const kept = new Set(texts);
  // For a block that Readability split or joined.
  const joined = texts.join("");
  const isLost = (block: Block) => {
    const text = bare(block.text);
    return isSubstantial(block) && !kept.has(text) && !joined.includes(text);
  };
  const total = (of: ReadonlyArray<Block>) =>
    of.reduce((length, { text }) => length + lengthOf(text), 0);
  const lost = blocks.filter(isLost);
  return lost.length === 0 ? 0 : total(lost) / total(blocks);
};
