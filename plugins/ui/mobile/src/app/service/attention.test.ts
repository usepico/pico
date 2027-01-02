import { describe, expect, it } from "@effect/vitest";
import { aboutOf, attentionOf, MAX_ABOUT, MAX_WAITING } from "@usepico/ui-mobile/attention";

const row = (session: string, about: string | null = "Publish 2026.1231.1 to npm?") => ({
  session,
  since: 1_767_200_000_000,
  about,
});

describe("what the phone takes from a host's attention", () => {
  it("keeps a value that the host's pico sent", () => {
    expect(attentionOf({ running: 2, waiting: [row("01KDVDNA006WS0A7AS7VS1T4T1")] })).toStrictEqual(
      {
        running: 2,
        waiting: [row("01KDVDNA006WS0A7AS7VS1T4T1")],
      },
    );
  });

  it("cuts `about` to 200 characters and never inside one, an emoji made of several code points included", () => {
    const family = "👨‍👩‍👧";
    const cut = aboutOf(family.repeat(300));
    expect([...new Intl.Segmenter().segment(cut ?? "")].length).toBe(MAX_ABOUT);
    expect(cut).toBe(family.repeat(MAX_ABOUT));
  });

  it("makes `about` one line, and leaves text that reads right to left and HTML as it is, for the view to draw as text", () => {
    expect(aboutOf("Run it?\n\n  Yes\tor no")).toBe("Run it? Yes or no");
    expect(aboutOf("<img src=x onerror=alert(1)> שלום")).toBe("<img src=x onerror=alert(1)> שלום");
  });

  it("takes out the characters that reorder the text around `about`", () => {
    expect(aboutOf("safe \u202egnp.exe\u202c now \u2066x\u2069")).toBe("safe gnp.exe now x");
  });

  it("has no `about` for a text that is empty once cleaned", () => {
    expect(aboutOf(" \n\t\u202e ")).toBeNull();
  });

  it("keeps at most 100 rows, the oldest first, and bounds the numbers", () => {
    const many = Array.from({ length: 400 }, (_, i) => row(`s${i}`));
    const kept = attentionOf({ running: 1e12, waiting: many });
    expect(kept?.waiting).toHaveLength(MAX_WAITING);
    expect(kept?.waiting[0]?.session).toBe("s0");
    expect(kept?.running).toBe(9999);
    expect(attentionOf({ running: -5, waiting: [{ ...row("a"), since: -1e20 }] })).toStrictEqual({
      running: 0,
      waiting: [{ ...row("a"), since: 0 }],
    });
  });

  it("has no attention for something that is not one, and drops a row whose session id cannot go back to its host as it is", () => {
    for (const nonsense of [
      null,
      7,
      "x",
      {},
      { running: "1", waiting: [] },
      { running: 1, waiting: {} },
      { running: 1, waiting: [{ session: 1 }] },
    ])
      expect(attentionOf(nonsense)).toBeNull();
    expect(
      attentionOf({
        running: 0,
        waiting: [row("ok"), row("bad id"), row(""), row("x".repeat(201))],
      })?.waiting.map(({ session }) => session),
    ).toStrictEqual(["ok"]);
  });
});
