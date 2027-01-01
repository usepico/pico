import { describe, expect, it } from "@effect/vitest";
import type { Job } from "@usepico/jobs/api";
import { Seq, SessionId } from "@usepico/transcript/api";
import { startedAfter } from "@usepico/rewind-ui/testing";

const job = (id: string, start: number, state: Job["state"] = "running"): Job =>
  ({
    id,
    session: SessionId.make("01KDVDNA006WS0A7AS7VS1T4T1"),
    owner: "pico/shell",
    title: id,
    cancel: "pico/shell/cancel",
    state,
    started: 0,
    start,
    ended: null,
  }) as unknown as Job;

describe("the jobs the bar names while a message is edited", () => {
  it("are the running ones that began at or after the message, and no one that began before it or ended", () => {
    const jobs = [
      job("before", 4),
      job("at", 5),
      job("after", 9),
      job("done", 9, "done"),
      job("cancelled", 9, "cancelled"),
    ];
    expect(startedAfter(jobs, Seq.make(5)).map(({ id }) => id)).toStrictEqual(["at", "after"]);
  });
});
