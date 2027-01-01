import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Mount from "effect/ui/Mount";
import * as UiSchema from "effect/ui/UiSchema";
import * as Html from "effect/ui/html/Html";
import { type FrameCommand, FrameReport, frameFile } from "@usepico/ui/client";
import { scrolledEvent } from "@usepico/files-ui/api";
import { contentViewportHeight, HtmlView, maxContentHeight } from "../api.ts";
import styles from "./view.module.css";

const answerWithin = 3000;

const replaceAfter = 10_000;

const frameUrl = new URL(frameFile, import.meta.url).href;

// The frame has no origin of its own, so it cannot load the window's font and is sent its bytes. A shell
// that serves none has the page use the fonts of the system.
// @effect-diagnostics-next-line globalFetch:off -- one plain read of a static file of the window's own origin
const fontBytes = fetch(new URL("onest.woff2", import.meta.url))
  .then((response) => (response.ok ? response.arrayBuffer() : null))
  .then((bytes) => (bytes === null ? null : new Uint8Array(bytes)))
  .catch(() => null);

const decode = Schema.decodeUnknownOption(FrameReport);

const minimumBetweenOpens = 1000;

const Message = UiSchema.TaggedEnum({ Height: { height: Schema.Finite } });

// The tokens on the window's root, which a theme plugin may add to, and the color-scheme it has.
const themeOf = () => {
  const root = document.documentElement;
  const tokens: Record<string, string> = {};
  for (const name of root.style)
    if (name.startsWith("--")) tokens[name] = root.style.getPropertyValue(name);
  return { tokens, scheme: getComputedStyle(root).colorScheme };
};

interface Page {
  readonly html: string;
  readonly mode: "content" | "fill";
}

// A frame has the page it was opened for, and is sent no other, since a page in it may ask for its page at any
// time. loads and reports count what the browser and the page have said of it.
interface Slot {
  readonly frame: HTMLIFrameElement;
  readonly page: Page;
  loads: number;
  reports: number;
  pongs: number;
  sent: number;
}

// Keeps one frame showing the page. A new html gets a new frame, since a page written into a frame that has
// run another keeps that one's names and timers. The new frame replaces the old one when it has loaded, or
// after ten seconds, and starts where the old one is scrolled, which the window asks it, or takes from its last
// report when it does not answer in time. A frame that loads again, as when its tab moves to another Panel,
// is a new document and is sent its page again.
const ShowFrame = Mount.makeStream(
  "ShowFrame",
  {
    args: {
      html: Schema.String,
      title: Schema.String,
      mode: Schema.Literals(["content", "fill"]),
      top: Schema.Finite,
    },
  },
  (node: HTMLElement, first, changes) =>
    Stream.callback<typeof Message.Type>((heights) =>
      Effect.gen(function* () {
        let current = first;
        let scroll = first.top;
        let shown: Slot | undefined;
        let waiting: Slot | undefined;
        let held: number | undefined;
        let handing: Slot | undefined;
        let recovered = false;
        let lastOpen = -minimumBetweenOpens;
        const font = yield* Effect.promise(() => fontBytes);
        const open = (page: Page) => {
          const frame = document.createElement("iframe");
          const slot: Slot = { frame, page, loads: 0, reports: 0, pongs: 0, sent: 0 };
          frame.setAttribute("sandbox", "allow-scripts allow-forms");
          frame.setAttribute("referrerpolicy", "no-referrer");
          frame.title = current.title;
          const replacing = shown !== undefined;
          frame.inert = replacing;
          // A healthy frame loads twice, once as its document and once when the page is written into it, and
          // says ready and loaded. One that has loaded more often has been taken to an address it may not
          // load, and what loads there is an error page that never answers.
          frame.addEventListener("load", () => {
            slot.loads += 1;
            // @effect-diagnostics-next-line globalTimers:off -- a DOM event handler outside any Effect
            setTimeout(() => lost(slot), answerWithin);
          });
          // @effect-diagnostics-next-line globalTimers:off -- a DOM event handler outside any Effect
          if (replacing) setTimeout(() => promote(slot), replaceAfter);
          frame.src = frameUrl;
          node.append(frame);
          return slot;
        };
        const send = (slot: Slot) => {
          const { frame, page } = slot;
          slot.sent = scroll;
          const command: FrameCommand = {
            kind: "page",
            html: page.html,
            scroll,
            mode: page.mode,
            font,
            ...themeOf(),
          };
          frame.contentWindow?.postMessage(command, "*");
        };
        // A page that sets location, or refreshes, takes its frame to an address the window does not allow it, and
        // what loads there is an error page that answers nothing. A frame that has loaded more often than it has
        // said so is asked once if it is still there: the web view of the phone cancels such a navigation and
        // keeps the page, which then answers. One that does not is shown again, once.
        const lost = (slot: Slot) => {
          if (slot.loads <= slot.reports || recovered || !slot.frame.isConnected) return;
          const before = slot.pongs;
          const ping: FrameCommand = { kind: "ping" };
          slot.frame.contentWindow?.postMessage(ping, "*");
          // @effect-diagnostics-next-line globalTimers:off -- a DOM event handler outside any Effect
          setTimeout(() => {
            if (slot.pongs > before) slot.reports = slot.loads;
            else recover(slot);
          }, answerWithin);
        };
        const recover = (slot: Slot) => {
          if (recovered || !slot.frame.isConnected) return;
          if (slot === shown && waiting !== undefined) return;
          recovered = true;
          if (slot === waiting) waiting.frame.remove();
          waiting = open(slot.page);
        };
        const swap = (slot: Slot) => {
          if (slot !== waiting) return;
          handing = undefined;
          shown?.frame.remove();
          shown = slot;
          waiting = undefined;
          slot.frame.inert = false;
          if (scroll !== 0 || slot.sent !== 0) {
            const command: FrameCommand = { kind: "scroll", top: scroll };
            slot.frame.contentWindow?.postMessage(command, "*");
          }
          if (held !== undefined) Queue.offerUnsafe(heights, Message.Height({ height: held }));
        };
        const promote = (slot: Slot) => {
          if (slot !== waiting || handing === slot) return;
          if (shown === undefined) return swap(slot);
          handing = slot;
          const ask: FrameCommand = { kind: "ping" };
          shown.frame.contentWindow?.postMessage(ask, "*");
          // @effect-diagnostics-next-line globalTimers:off -- a DOM event handler outside any Effect
          setTimeout(() => swap(slot), answerWithin);
        };
        // Chromium says on a message whether its frame was clicked, and its window.open does not use the click up.
        // WebKit says nothing, and its web view refuses a window.open whose message was not sent in a tap of the frame.
        const openOutside = (
          event: MessageEvent & { readonly userActivation?: { readonly isActive: boolean } | null },
          url: string,
        ) => {
          if ("userActivation" in event) {
            const now = performance.now();
            if (event.userActivation?.isActive !== true || now - lastOpen < minimumBetweenOpens)
              return;
            lastOpen = now;
          }
          window.open(url, "_blank", "noopener,noreferrer");
        };
        const onMessage = (event: MessageEvent) => {
          const slot = [shown, waiting].find((each) => each?.frame.contentWindow === event.source);
          if (slot === undefined) return;
          const report = Option.getOrUndefined(decode(event.data));
          if (report === undefined) return;
          if (report.kind === "scroll" && report.reader && slot === shown)
            node.dispatchEvent(
              new CustomEvent(scrolledEvent, { bubbles: true, detail: report.top }),
            );
          if (report.kind === "ready" || report.kind === "loaded") slot.reports += 1;
          if (report.kind === "pong") {
            slot.pongs += 1;
            if (slot === shown && handing !== undefined) {
              scroll = report.top;
              swap(handing);
            }
          }
          if (report.kind === "ready") send(slot);
          else if (report.kind === "loaded") promote(slot);
          else if (report.kind === "height") {
            if (slot === waiting) held = report.height;
            if (shown === undefined) promote(slot);
            if (slot === shown)
              Queue.offerUnsafe(heights, Message.Height({ height: report.height }));
          } else if (report.kind === "open") {
            if (slot === shown) openOutside(event, report.url);
          } else if (report.kind === "scroll" && slot === shown) scroll = report.top;
        };
        const retheme = () => {
          const command: FrameCommand = { kind: "theme", ...themeOf() };
          for (const slot of [shown, waiting]) slot?.frame.contentWindow?.postMessage(command, "*");
        };
        yield* Effect.acquireRelease(
          Effect.sync(() => {
            addEventListener("message", onMessage);
            const observer = new MutationObserver(retheme);
            observer.observe(document.documentElement, {
              attributes: true,
              attributeFilter: ["style"],
            });
            waiting = open(first);
            return observer;
          }),
          (observer) =>
            Effect.sync(() => {
              removeEventListener("message", onMessage);
              observer.disconnect();
              shown?.frame.remove();
              waiting?.frame.remove();
            }),
        );
        yield* Stream.runForEach(changes, (next) =>
          Effect.sync(() => {
            const same = next.html === current.html && next.mode === current.mode;
            current = next;
            for (const slot of [shown, waiting])
              if (slot !== undefined) slot.frame.title = next.title;
            if (same) return;
            waiting?.frame.remove();
            held = undefined;
            recovered = false;
            waiting = open(next);
          }),
        );
      }),
    ),
);

export const FrameView = Html.component({
  name: "HtmlFrame",
  props: HtmlView.props,
  model: Schema.Struct({ height: Schema.NullOr(Schema.Finite) }),
  message: Message,
}).make({
  init: () => ({ height: null }),
  update: { Height: ($, { height }) => $.evolve({ height: () => height }) },
  view: (h, { height }) => {
    const { html, title } = h.props;
    const mode = h.props.height === "fill" ? "fill" : "content";
    return h.span
      .class(styles.frame, mode === "fill" ? styles.fill : styles.content)
      .style(
        mode === "fill"
          ? {}
          : height === null
            ? { height: "0px", "--html-ui-frame": `${contentViewportHeight}px` }
            : { height: `${Math.min(height, maxContentHeight)}px` },
      )
      .onMount(ShowFrame({ html, title, mode, top: h.props.top ?? 0 }));
  },
});
