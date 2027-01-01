// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from "@effect/vitest";
import { makeBar } from "@usepico/ui-mobile/back-count";
import { styles } from "@usepico/ui-mobile/shell";
import type { Stack } from "./stack.ts";

const page = (id: string): Stack[number] => ({ id, tab: { feature: `f/${id}`, props: {} } });
const deep: Stack = [page("home"), page("chat")];
const home: Stack = [page("home")];

let header: HTMLElement;
const bar = () => makeBar(header, { back: () => {}, menu: () => {}, hosts: () => {} });
const count = () => header.querySelector<HTMLElement>(".pico-back-count");
const back = () => header.querySelector<HTMLElement>("button[aria-label^=Back]");

beforeEach(() => {
  document.body.innerHTML = "<header></header>";
  header = document.querySelector("header") as HTMLElement;
});

describe("the number at the back button", () => {
  it("says how many sessions wait on the user's other hosts, to the eye and to VoiceOver, and names no host", () => {
    const made = bar();
    made.show(deep, "Chat", false);
    made.host({ name: "Harbor", hostId: "a".repeat(64), othersNeedYou: 3 });
    expect(count()?.hidden).toBe(false);
    expect(count()?.textContent).toBe("3");
    expect(back()?.getAttribute("aria-label")).toBe("Back. 3 sessions need you on other hosts");
    made.host({ name: "Harbor", hostId: "a".repeat(64), othersNeedYou: 1 });
    expect(back()?.getAttribute("aria-label")).toBe("Back. 1 session needs you on other hosts");
  });

  it("follows each change while the conversation is open, and is gone at 0 or from an app that sends no number", () => {
    const made = bar();
    made.show(deep, "Chat", false);
    made.host({ name: "Harbor", hostId: "a".repeat(64), othersNeedYou: 2 });
    made.host({ name: "Harbor", hostId: "a".repeat(64), othersNeedYou: 0 });
    expect(count()?.hidden).toBe(true);
    expect(back()?.getAttribute("aria-label")).toBe("Back");
    made.host({ name: "Harbor", hostId: "a".repeat(64), othersNeedYou: 4 });
    made.host({ name: "Harbor", hostId: "a".repeat(64) });
    expect(count()?.hidden).toBe(true);
  });

  it("writes 99+ above 99, and keeps a number that is not sane out", () => {
    const made = bar();
    made.show(deep, "Chat", false);
    made.host({ name: "Harbor", hostId: "a".repeat(64), othersNeedYou: 150 });
    expect(count()?.textContent).toBe("99+");
    made.host({ name: "Harbor", hostId: "a".repeat(64), othersNeedYou: -4 });
    expect(count()?.hidden).toBe(true);
  });

  it("draws the number as a badge over the back button, and nothing while it is hidden", () => {
    document.head.innerHTML = `<style>${styles}</style>`;
    const made = bar();
    made.show(deep, "Chat", false);
    made.host({ name: "Harbor", hostId: "a".repeat(64), othersNeedYou: 0 });
    expect(getComputedStyle(count() as HTMLElement).display).toBe("none");
    made.host({ name: "Harbor", hostId: "a".repeat(64), othersNeedYou: 3 });
    expect(getComputedStyle(count() as HTMLElement).position).toBe("absolute");
  });

  it("is on the back button, which home does not show", () => {
    const made = bar();
    made.show(home, "Sessions", false);
    made.host({ name: "Harbor", hostId: "a".repeat(64), othersNeedYou: 2 });
    expect(back()?.hidden).toBe(true);
  });
});
