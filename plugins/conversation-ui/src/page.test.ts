import { expect, it } from "@effect/vitest";
import { SessionId } from "@usepico/transcript/api";
import type { Draft } from "@usepico/ui/client";
import { WorkspaceId } from "@usepico/workspaces/api";
import { Page, pageOf } from "./ui/page.ts";

const [old, fresh] = [
  SessionId.make("01KDVDNA006WS0A7AS7VS1T4T1"),
  SessionId.make("01KDVDNA006WS0A7AS7VS1T4T2"),
];
const workspace = WorkspaceId.make("01KDVDNA006WS0A7AS7VS1W0W1");

it("shows the page of the draft a tab's session moved to, and not a deleted session", () => {
  const moved: Draft = {
    session: fresh,
    from: old,
    start: { workspace, model: null },
    text: "hello",
    images: [],
    messages: [],
  };
  expect(pageOf(old, [moved], [])).toStrictEqual(Page.New({ workspace }));
  expect(pageOf(fresh, [moved], [])).toStrictEqual(Page.New({ workspace }));
});
