import type { HostsView } from "../../page/api.ts";
import { button, type H, Message, problemOf } from "./hosts-message.ts";

export const notice = (h: H, view: HostsView) =>
  view._tag === "Ready" && view.pending !== null
    ? h.div
        .key("notice")
        .class("pico-notice")
        .attr("role", "status")
        .children(
          h.span(`Removed ${view.pending.name}. Its sessions stay there.`),
          button(h, "Undo", Message.PressedUndo({ name: view.pending.name }), "undo"),
        )
    : undefined;

// A bar with the name of the screen in the middle, and a way back on the left when there is somewhere to go.
export const bar = (h: H, title: string, back: typeof Message.Type | undefined) =>
  h.header
    .class("pico-bar")
    .children(
      back === undefined
        ? h.span.class("pico-bar-slot")
        : h.button
            .key("back")
            .attr("type", "button")
            .class("pico-bar-slot pico-back")
            .attr("aria-label", "Back")
            .on("click", back)
            .children(h.span.class("pico-chevron").attr("aria-hidden", "true")),
      h.h1.attr("id", h.id("title")).children(title),
      h.span.class("pico-bar-slot"),
    );

// The words around a ring of circles, the way the phone says that it has no host yet.
export const start = (h: H, failure: string | null) =>
  h.section
    .key("start")
    .class("pico-start")
    .attr("aria-labelledby", h.id("title"))
    .children(
      h.div
        .class("pico-mark")
        .attr("aria-hidden", "true")
        .children(...Array.from({ length: 16 }, (_, at) => h.span.key(`${at}`))),
      h.h1.attr("id", h.id("title")).children("Where does pico run?"),
      h.p(
        "pico works on your computer, and this phone talks to it. To get a code, open Pair a phone in pico's settings there, or run usepico pair in a terminal.",
      ),
      problemOf(h, failure),
      h.button
        .key("scan")
        .class("pico-button pico-main")
        .attr("type", "button")
        .on("click", Message.PressedAdd({ scan: true }))
        .children("Scan the code"),
      h.button
        .key("enter")
        .class("pico-button pico-quiet")
        .attr("type", "button")
        .on("click", Message.PressedAdd({ scan: false }))
        .children("Enter it by hand"),
    );

export const unreadable = (
  h: H,
  problem: string,
  confirming: boolean,
  again: boolean,
  failure: string | null,
) =>
  h.section
    .key("unreadable")
    .class("pico-start")
    .attr("role", "alert")
    .children(
      h.h1("This phone could not read its hosts"),
      h.p(`${problem}. Nothing was changed.`),
      again && h.p("It was read again just now, and it is still unreadable."),
      problemOf(h, failure),
      button(h, "Read it again", Message.PressedReadAgain(), "again", { look: "main" }),
      confirming
        ? h.div
            .key("confirm")
            .children(
              h.p("This forgets every host on this phone. Their sessions stay on their computers."),
              h.button
                .key("over")
                .class("pico-button pico-filled")
                .attr("type", "button")
                .on("click", Message.PressedStartOver())
                .children("Start over with an empty list"),
              button(h, "Keep it", Message.Declined(), "keep"),
            )
        : button(h, "Start over…", Message.PressedStartOver(), "start-over"),
    );

export const home = (h: H) =>
  h.section
    .key("home")
    .class("pico-start")
    .children(
      h.h1("Hosts"),
      h.p(
        "bun run mobile started this app on the pico of its home, and the app stays with that one. To add hosts, stop bun run mobile, close the app and open it again.",
      ),
      button(h, "Close", Message.PressedClose(), "close", { look: "main" }),
    );
