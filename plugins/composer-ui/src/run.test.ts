import { describe, expect, it } from "@effect/vitest";
import * as Schema from "effect/Schema";
import { buttonOf, openRun } from "@usepico/composer-ui/testing";
import { Entry, Seq, SessionId } from "@usepico/transcript/api";
import { type Draft, DraftImageId } from "@usepico/ui/client";
import { WorkspaceId } from "@usepico/workspaces/api";

const session = SessionId.make("01KDVDNA006WS0A7AS7VS1T4T1");
const seq = Schema.decodeSync(Seq);
const entries = (...kinds: ReadonlyArray<string>) =>
  kinds.map((kind, index) =>
    Schema.decodeSync(Entry)({ seq: index + 1, session, at: 0, kind, key: null, data: {} }),
  );
const draft = (over: Partial<Draft> = {}): Draft => ({
  session,
  start: null,
  text: "",
  images: [],
  messages: [],
  ...over,
});

describe("openRun", () => {
  it("is the newest run-start with its session unless a run-end follows it", () => {
    expect(openRun(entries())).toBeNull();
    expect(openRun(entries("input"))).toBeNull();
    expect(openRun(entries("input", "run-start"))).toStrictEqual({ session, run: 2 });
    expect(openRun(entries("run-start", "reply", "run-end"))).toBeNull();
    expect(openRun(entries("run-start", "run-end", "input", "run-start", "reply"))).toStrictEqual({
      session,
      run: 4,
    });
  });
});

describe("buttonOf", () => {
  it("is Stop for an empty field in an open run, Stopping once that run is stopped, and Send otherwise", () => {
    expect(buttonOf(draft(), seq(4), null, false)).toBe("Stop");
    expect(buttonOf(draft(), seq(4), seq(4), false)).toBe("Stopping");
    expect(buttonOf(draft(), seq(6), seq(4), false)).toBe("Stop");
    expect(buttonOf(draft(), null, null, false)).toBe("Send");
    expect(buttonOf(draft({ text: "hi" }), seq(4), seq(4), false)).toBe("Send");
    expect(buttonOf(draft({ text: "  \n" }), seq(4), null, false)).toBe("Stop");
    expect(
      buttonOf(
        draft({ images: [{ id: DraftImageId.make("i"), name: "a.png" }] }),
        seq(4),
        null,
        false,
      ),
    ).toBe("Send");
  });

  it("is Send for a draft that is no session yet", () => {
    expect(
      buttonOf(
        draft({
          start: { workspace: WorkspaceId.make("01KDVDNA006WS0A7AS7VS1W0W1"), model: null },
        }),
        seq(4),
        null,
        false,
      ),
    ).toBe("Send");
  });

  it("is Send for an empty field while the run is paused, and never Stop or Stopping", () => {
    expect(buttonOf(draft(), seq(4), null, true)).toBe("Send");
    expect(buttonOf(draft(), seq(4), seq(4), true)).toBe("Send");
    expect(buttonOf(draft({ text: "hi" }), seq(4), null, true)).toBe("Send");
  });
});
