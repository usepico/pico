import { describe, expect, it } from "@effect/vitest";
import * as Schema from "effect/Schema";
import { Entry } from "@usepico/transcript/api";
import { Row, Rows } from "@usepico/conversation-ui/api";
import { duration, workedLabel } from "@usepico/conversation-ui/duration";
import { outlined } from "@usepico/conversation-ui/outline";
import { foldRows, seedRows, textOf } from "@usepico/conversation-ui/rows";

const session = "01KDVDNA006WS0A7AS7VS1T4T1";
const model = { provider: "anthropic", model: "claude-fable-5" };
const usage = { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 };

const entry = (
  seq: number,
  at: number,
  kind: string,
  data: Schema.Json,
  key: string | null = null,
) => Schema.decodeSync(Entry)({ seq, session, at, kind, key, data });

const reply = (seq: number, at: number, content: ReadonlyArray<Schema.Json>) =>
  entry(seq, at, "model-result", { _tag: "Reply", model, content, stop: "end", usage, seen: 1 });

const input = (seq: number, at: number, text: string, notice?: true) =>
  entry(
    seq,
    at,
    "input",
    notice === undefined ? { from: "pico/server", text } : { from: "pico/jobs", text, notice },
    `01KDVDNAZ9GMVY4WD7SY5WW${String(seq).padStart(3, "0")}`,
  );

const row = (key: string, type: string, seqs: ReadonlyArray<number>, data: Schema.Json): Row =>
  Schema.decodeSync(Row)({ key, type, seqs, data });

const folded = (entries: ReadonlyArray<Entry>) => foldRows(seedRows(entries));

describe("the seed rows", () => {
  it("are one row of pico/conversation-ui/entry for each entry, keyed by its seq, with its kind, key, at and data", () => {
    expect(seedRows([entry(4, 1000, "rewind", { after: 1 }), input(5, 2000, "hi")])).toStrictEqual([
      {
        key: "4",
        type: "pico/conversation-ui/entry",
        seqs: [4],
        data: { kind: "rewind", key: null, at: 1000, data: { after: 1 } },
      },
      {
        key: "5",
        type: "pico/conversation-ui/entry",
        seqs: [5],
        data: {
          kind: "input",
          key: "01KDVDNAZ9GMVY4WD7SY5WW005",
          at: 2000,
          data: { from: "pico/server", text: "hi" },
        },
      },
    ]);
  });
});

describe("pico/conversation-ui's init handler", () => {
  it("shows a turn as the user's message, one steps row for its thinking and tool calls with each call's result, and the reply, and leaves out run-start, model and a run that ended Done", () => {
    const rows = folded([
      entry(1, 1000, "model", { model }, "model"),
      input(2, 2000, "fix the bug"),
      entry(3, 3000, "run-start", {}),
      reply(4, 5000, [
        { type: "thinking", text: "look first" },
        { type: "call", id: "call-1", name: "bash", input: { command: "ls" } },
      ]),
      entry(5, 6000, "tool-result", { call: "call-1", failed: false, text: "a.ts" }),
      reply(6, 9000, [{ type: "text", text: "Fixed." }]),
      entry(7, 9100, "run-end", { _tag: "Done" }),
    ]);
    expect(rows).toStrictEqual([
      row("2", "pico/conversation-ui/user", [2], { text: "fix the bug", at: 2000 }),
      row("4:0", "pico/conversation-ui/steps", [4, 5], {
        items: [
          row("4:0", "pico/conversation-ui/thinking", [4], { text: "look first" }),
          row("4:1", "pico/conversation-ui/tool-call", [4, 5], {
            id: "call-1",
            name: "bash",
            input: { command: "ls" },
            result: { failed: false, text: "a.ts" },
          }),
        ],
        openedAt: 3000,
        closedAt: 9000,
        lastAt: 9000,
      }),
      row("6:0", "pico/conversation-ui/assistant", [6], { text: "Fixed.", at: 9000, last: true }),
    ]);
  });

  it("shows no row for a completion entry, and keeps the steps row open across one written between a call and its result", () => {
    const rows = folded([
      input(1, 1000, "go"),
      reply(2, 2000, [{ type: "call", id: "call-1", name: "bash", input: {} }]),
      entry(3, 2500, "completion", { purpose: "guard", model, usage }),
      entry(6, 2700, "title", { title: "Go" }, "title"),
      entry(4, 3000, "tool-result", { call: "call-1", failed: false, text: "ok" }),
      entry(5, 3500, "completion", { purpose: "guard", model, usage }),
    ]);
    expect(rows).toStrictEqual([
      row("1", "pico/conversation-ui/user", [1], { text: "go", at: 1000 }),
      row("2:0", "pico/conversation-ui/steps", [2, 4], {
        items: [
          row("2:0", "pico/conversation-ui/tool-call", [2, 4], {
            id: "call-1",
            name: "bash",
            input: {},
            result: { failed: false, text: "ok" },
          }),
        ],
        openedAt: 1000,
        closedAt: null,
        lastAt: 3000,
      }),
    ]);
  });

  it("gives an open steps row the time of the newest entry as lastAt, for the label of a paused run", () => {
    const work = [
      entry(1, 1000, "input", { text: "go" }),
      entry(2, 2000, "run-start", {}),
      reply(3, 3000, [{ type: "call", id: "a", name: "bash", input: {} }]),
      entry(4, 4500, "resume", {}),
    ];
    expect(folded(work)[1]?.data).toMatchObject({ closedAt: null, lastAt: 4500 });
  });

  it("folds the outline's entries into the same rows, where the text, input and result that did not cross are absent, while an empty text that was fetched is there", () => {
    const entries = [
      input(1, 1000, "go"),
      reply(2, 2000, [
        { type: "thinking", text: "" },
        { type: "call", id: "a", name: "bash", input: { command: "ls" } },
        { type: "call", id: "b", name: "read", input: {} },
      ]),
      entry(3, 3000, "tool-result", { call: "a", failed: true, text: "no", output: null }),
      reply(4, 4000, [{ type: "text", text: "Done" }]),
    ];
    const steps = (thinking: Schema.Json, bash: Schema.Json, read: Schema.Json) => [
      row("1", "pico/conversation-ui/user", [1], { text: "go", at: 1000 }),
      row("2:0", "pico/conversation-ui/steps", [2, 3], {
        items: [
          row("2:0", "pico/conversation-ui/thinking", [2], thinking),
          row("2:1", "pico/conversation-ui/tool-call", [2, 3], bash),
          row("2:2", "pico/conversation-ui/tool-call", [2], read),
        ],
        openedAt: 1000,
        closedAt: 4000,
        lastAt: 4000,
      }),
      row("4:0", "pico/conversation-ui/assistant", [4], { text: "Done", at: 4000, last: false }),
    ];
    const outline = entries.map(outlined);
    expect(folded(outline)).toStrictEqual(
      steps(
        {},
        { id: "a", name: "bash", result: { failed: true } },
        { id: "b", name: "read", result: null },
      ),
    );
    expect(folded(entries)).toStrictEqual(
      steps(
        { text: "" },
        {
          id: "a",
          name: "bash",
          input: { command: "ls" },
          result: { failed: true, text: "no", output: null },
        },
        { id: "b", name: "read", input: {}, result: null },
      ),
    );
  });

  it("splits a model result into its parts in order, so text between tool calls shows and each run of steps is a row of its own", () => {
    const rows = folded([
      input(1, 1000, "go"),
      reply(2, 2000, [
        { type: "text", text: "First" },
        { type: "call", id: "call-1", name: "bash", input: {} },
        { type: "text", text: "Then" },
      ]),
    ]);
    expect(rows.map(({ key, type }) => `${key} ${type}`)).toStrictEqual([
      "1 pico/conversation-ui/user",
      "2:0 pico/conversation-ui/assistant",
      "2:1 pico/conversation-ui/steps",
      "2:2 pico/conversation-ui/assistant",
    ]);
    expect(rows[2]?.data).toMatchObject({ openedAt: 1000, closedAt: 2000 });
  });

  it("gives each text of a reply the reply's embeds, from the outline as in full", () => {
    const embeds = [{ path: "/a.png", type: "acme/shot-ui/shot", data: { width: 40, height: 20 } }];
    const said = entry(2, 2000, "model-result", {
      _tag: "Reply",
      model,
      content: [
        { type: "text", text: "First" },
        { type: "call", id: "call-1", name: "bash", input: {} },
        { type: "text", text: "![](/a.png)" },
      ],
      stop: "end",
      usage,
      seen: 1,
      embeds,
    });
    for (const entries of [[said], [outlined(said)]])
      expect(
        folded(entries).flatMap(({ type, data }) =>
          type === "pico/conversation-ui/assistant" ? [data] : [],
        ),
      ).toStrictEqual([
        { text: "First", embeds, at: 2000, last: false },
        { text: "![](/a.png)", embeds, at: 2000, last: false },
      ]);
  });

  it("gives each text the time of its own reply, and marks only the last text of a run that has ended", () => {
    const run = (end: Schema.Json | null) => [
      input(1, 1000, "go"),
      entry(2, 1500, "run-start", {}),
      reply(3, 2000, [{ type: "text", text: "Looking" }]),
      reply(4, 3000, [{ type: "call", id: "c", name: "bash", input: {} }]),
      entry(5, 3500, "tool-result", { call: "c", failed: false, text: "ok" }),
      reply(6, 4000, [
        { type: "text", text: "Almost" },
        { type: "call", id: "d", name: "bash", input: {} },
      ]),
      entry(7, 4500, "tool-result", { call: "d", failed: false, text: "ok" }),
      reply(8, 5000, [{ type: "text", text: "Done" }]),
      ...(end === null ? [] : [entry(9, 5500, "run-end", end)]),
    ];
    const texts = (entries: ReadonlyArray<Entry>) =>
      folded(entries).flatMap(({ type, data }) =>
        type === "pico/conversation-ui/assistant"
          ? [[(data as { at: number }).at, (data as { last: boolean }).last]]
          : [],
      );
    expect(texts(run({ _tag: "Done" }))).toStrictEqual([
      [2000, false],
      [4000, false],
      [5000, true],
    ]);
    expect(texts(run(null))).toStrictEqual([
      [2000, false],
      [4000, false],
      [5000, false],
    ]);
    for (const end of [
      { _tag: "WaitingForUser" },
      { _tag: "Interrupted" },
      { _tag: "Failed", error: "x" },
    ])
      expect(texts(run(end)).map(([, last]) => last)).toStrictEqual([false, false, true]);
  });

  it("marks the last text of each run that has ended, and none for a run of tool calls only", () => {
    const entries = [
      input(1, 1000, "first"),
      reply(2, 2000, [{ type: "text", text: "One" }]),
      entry(3, 2100, "run-end", { _tag: "Done" }),
      input(4, 3000, "second"),
      reply(5, 4000, [{ type: "call", id: "c", name: "bash", input: {} }]),
      entry(6, 4100, "tool-result", { call: "c", failed: false, text: "ok" }),
      entry(7, 4200, "run-end", { _tag: "Done" }),
      input(8, 5000, "third"),
      reply(9, 6000, [{ type: "text", text: "Three" }]),
    ];
    const lasts = folded(entries).flatMap(({ type, data }) =>
      type === "pico/conversation-ui/assistant" ? [(data as { last: boolean }).last] : [],
    );
    expect(lasts).toStrictEqual([true, false]);
  });

  it("does not mark the text of a run that never ended when a later run of tool calls ends", () => {
    const entries = [
      input(1, 1000, "first"),
      entry(2, 1100, "run-start", {}),
      reply(3, 2000, [{ type: "text", text: "Lost" }]),
      input(4, 3000, "second"),
      entry(5, 3100, "run-start", {}),
      reply(6, 4000, [{ type: "call", id: "c", name: "bash", input: {} }]),
      entry(7, 4100, "tool-result", { call: "c", failed: false, text: "ok" }),
      entry(8, 4200, "run-end", { _tag: "Done" }),
    ];
    const lasts = folded(entries).flatMap(({ type, data }) =>
      type === "pico/conversation-ui/assistant" ? [(data as { last: boolean }).last] : [],
    );
    expect(lasts).toStrictEqual([false]);
  });

  it("leaves the steps open while no reply, next input or run-end follows them, and closes them at the input or run-end that does", () => {
    const work = [
      input(1, 1000, "go"),
      entry(2, 1500, "run-start", {}),
      reply(3, 4000, [{ type: "thinking", text: "hmm" }]),
    ];
    expect(folded(work)[1]?.data).toMatchObject({ openedAt: 1500, closedAt: null });
    expect(folded([...work, input(4, 7000, "stop")])[1]?.data).toMatchObject({ closedAt: 7000 });
    expect(folded([...work, entry(4, 8000, "run-end", { _tag: "Done" })])[1]?.data).toMatchObject({
      closedAt: 8000,
    });
  });

  it("gives a run that ended Interrupted or Failed a run-end row, and keeps a kind it does not know, data its schemas reject and other plugins' rows as they were", () => {
    const entries = [
      entry(1, 0, "run-end", { _tag: "Interrupted" }),
      entry(2, 0, "run-end", { _tag: "Failed", error: "the model is gone" }),
      input(3, 0, "job done", true),
      entry(4, 0, "rewind", { after: 0 }),
      entry(5, 0, "input", { text: 3 }, "01KDVDNAZ9GMVY4WD7SY5WW005"),
      entry(6, 0, "model-result", {
        _tag: "Error",
        model,
        error: { _tag: "Overflow", message: "too long" },
        seen: 1,
      }),
    ];
    const seeds = seedRows(entries);
    const theirs = row("x", "acme/notes-ui/notes", [4], ["a"]);
    expect(foldRows([...seeds.slice(0, 4), theirs, ...seeds.slice(4)])).toStrictEqual([
      row("1", "pico/conversation-ui/run-end", [1], { end: "Interrupted" }),
      row("2", "pico/conversation-ui/run-end", [2], { end: "Failed", error: "the model is gone" }),
      row("3", "pico/conversation-ui/notice", [3], { from: "pico/jobs", text: "job done" }),
      seeds[3],
      theirs,
      seeds[4],
    ]);
  });

  it("gives an input with a notice a notice row with the sending plugin and the text, as sent, between the rows around it and without the id or the time", () => {
    const text = '\n"bun test" failed (acme/worker, job J)\n* 1 <b>\n\n  indented\n';
    expect(
      folded([
        input(1, 0, "hi"),
        entry(
          2,
          0,
          "input",
          { from: "acme/github-watch", text, notice: true, start: 1 },
          "01KDVDNAZ9GMVY4WD7SY5WW002",
        ),
        input(3, 0, "bye"),
      ]),
    ).toStrictEqual([
      row("1", "pico/conversation-ui/user", [1], { text: "hi", at: 0 }),
      row("2", "pico/conversation-ui/notice", [2], { from: "acme/github-watch", text, start: 1 }),
      row("3", "pico/conversation-ui/user", [3], { text: "bye", at: 0 }),
    ]);
  });

  it("shows nothing for the title entry pico/titles writes, whatever its data", () => {
    const entries = [
      input(1, 0, "hi"),
      entry(2, 0, "title", { title: "Greeting" }, "title"),
      entry(3, 0, "title", { text: 3 }, "other"),
      reply(4, 0, [{ type: "text", text: "hello" }]),
    ];
    expect(folded(entries).map(({ type }) => type)).toStrictEqual([
      "pico/conversation-ui/user",
      "pico/conversation-ui/assistant",
    ]);
  });

  it("gives a run that ended WaitingForUser a row until a message that is not a notice follows its wait-for-user entry, also one that came in during the run, and closes the steps before it", () => {
    const waiting = [
      input(1, 1000, "ask me"),
      entry(2, 1500, "run-start", {}),
      reply(3, 2000, [{ type: "thinking", text: "hm" }]),
      entry(4, 3000, "wait-for-user", {}),
      entry(5, 4000, "run-end", { _tag: "WaitingForUser" }),
    ];
    const asked = row("5", "pico/conversation-ui/run-end", [5], { end: "WaitingForUser" });
    expect(folded(waiting).map(({ type }) => type)).toStrictEqual([
      "pico/conversation-ui/user",
      "pico/conversation-ui/steps",
      "pico/conversation-ui/run-end",
    ]);
    expect(folded(waiting)[1]?.data).toMatchObject({ closedAt: 4000 });
    expect(folded(waiting)[2]).toStrictEqual(asked);
    expect(folded([...waiting, input(6, 5000, "job done", true)]).at(-2)).toStrictEqual(asked);
    expect(folded([...waiting, input(6, 5000, "my answer")]).map(({ type }) => type)).toStrictEqual(
      ["pico/conversation-ui/user", "pico/conversation-ui/steps", "pico/conversation-ui/user"],
    );
    const answeredDuringRun = [
      ...waiting.slice(0, 4),
      input(5, 3500, "my answer"),
      entry(6, 4000, "run-end", { _tag: "WaitingForUser" }),
      entry(7, 4000, "run-start", {}),
    ];
    expect(folded(answeredDuringRun).map(({ type }) => type)).toStrictEqual([
      "pico/conversation-ui/user",
      "pico/conversation-ui/steps",
      "pico/conversation-ui/user",
    ]);
  });

  it("shows only the newest row of a run that waits for the user when a notice started another run that waited, and none once the user answered", () => {
    const twice = [
      input(1, 1000, "ask me"),
      entry(2, 1500, "run-start", {}),
      entry(3, 3000, "wait-for-user", {}),
      entry(4, 4000, "run-end", { _tag: "WaitingForUser" }),
      input(5, 5000, "job done", true),
      entry(6, 5000, "run-start", {}),
      entry(7, 6000, "wait-for-user", {}),
      entry(8, 7000, "run-end", { _tag: "WaitingForUser" }),
    ];
    const asked = (seq: number) =>
      row(String(seq), "pico/conversation-ui/run-end", [seq], { end: "WaitingForUser" });
    expect(folded(twice).filter(({ type }) => type.endsWith("/run-end"))).toStrictEqual([asked(8)]);
    expect(
      folded([...twice, input(9, 8000, "my answer")]).filter(({ type }) =>
        type.endsWith("/run-end"),
      ),
    ).toStrictEqual([]);
  });

  it("gives each switch of the model a row in its place with the model and its effort, also one that changes only the effort, and none to the model the session was created with", () => {
    const sol = { provider: "fake", model: "sol" };
    const high = { ...sol, effort: "high" };
    const rows = folded([
      entry(1, 1000, "model", { model }, "model"),
      input(2, 2000, "before"),
      entry(3, 3000, "model", { model: sol }),
      entry(4, 4000, "model", { model: high }),
      input(5, 5000, "after"),
    ]);
    expect(rows).toStrictEqual([
      row("2", "pico/conversation-ui/user", [2], { text: "before", at: 2000 }),
      row("3", "pico/conversation-ui/model-switch", [3], { model: sol }),
      row("4", "pico/conversation-ui/model-switch", [4], { model: high }),
      row("5", "pico/conversation-ui/user", [5], { text: "after", at: 5000 }),
    ]);
  });

  it("ends the steps at a switch during a run, gives the results after it to their calls in the steps before it, and opens new steps for the work after it", () => {
    const call = (id: string) => ({ type: "call", id, name: "bash", input: {} });
    const result = (seq: number, at: number, id: string) =>
      entry(seq, at, "tool-result", { call: id, failed: false, text: `result of ${id}` });
    const rows = folded([
      input(1, 1000, "go"),
      reply(2, 2000, [call("a"), call("b")]),
      result(3, 3000, "a"),
      entry(4, 4000, "model", { model }),
      result(5, 5000, "b"),
      reply(6, 6000, [call("c")]),
      result(7, 7000, "c"),
      reply(8, 8000, [{ type: "text", text: "Done" }]),
    ]);
    const answered = (id: string) => ({
      data: { id, result: { failed: false, text: `result of ${id}` } },
    });
    expect(rows.map(({ key, type, seqs }) => `${key} ${type} ${seqs.join(",")}`)).toStrictEqual([
      "1 pico/conversation-ui/user 1",
      "2:0 pico/conversation-ui/steps 2,3,5",
      "4 pico/conversation-ui/model-switch 4",
      "6:0 pico/conversation-ui/steps 6,7",
      "8:0 pico/conversation-ui/assistant 8",
    ]);
    expect(rows[1]?.data).toMatchObject({
      items: [answered("a"), answered("b")],
      openedAt: 1000,
      closedAt: 4000,
    });
    expect(rows[3]?.data).toMatchObject({
      items: [answered("c")],
      openedAt: 5000,
      closedAt: 8000,
    });
  });

  it("ends the steps at a row it does not fold, so the rows stay oldest first, and lets a resume entry between steps stay out of the way", () => {
    const call = (id: string) => ({ type: "call", id, name: "bash", input: {} });
    const theirs = row("x", "acme/notes-ui/notes", [9], ["a"]);
    const seeds = seedRows([
      input(1, 1000, "go"),
      reply(2, 2000, [call("a")]),
      entry(3, 2500, "resume", {}),
      entry(4, 3000, "tool-result", { call: "a", failed: false, text: "one" }),
      entry(5, 4000, "rewind", { after: 0 }),
      reply(6, 5000, [call("b")]),
      entry(7, 6000, "tool-result", { call: "b", failed: false, text: "two" }),
      reply(8, 7000, [call("c")]),
    ]);
    const rows = foldRows([...seeds, theirs, ...seedRows([reply(10, 9000, [call("d")])])]);
    expect(rows.map(({ key, type, seqs }) => `${key} ${type} ${seqs.join(",")}`)).toStrictEqual([
      "1 pico/conversation-ui/user 1",
      "2:0 pico/conversation-ui/steps 2,4",
      "5 pico/conversation-ui/entry 5",
      "6:0 pico/conversation-ui/steps 6,7,8",
      "x acme/notes-ui/notes 9",
      "10:0 pico/conversation-ui/steps 10",
    ]);
    expect(rows.map(({ data }) => data)).toMatchObject([
      {},
      { openedAt: 1000, closedAt: 4000 },
      {},
      { openedAt: 4000, closedAt: 7000 },
      ["a"],
      { openedAt: 7000, closedAt: null },
    ]);
  });

  it("answers the first unanswered call with a tool result's id in the last reply that made a call with that id, and keeps a result no such call is waiting for as it was", () => {
    const same = (name: string) => ({ type: "call", id: "same", name, input: {} });
    const result = (seq: number, text: string) =>
      entry(seq, 0, "tool-result", { call: "same", failed: false, text });
    const resultsOf = (rows: ReadonlyArray<Row>) =>
      rows.flatMap(({ data }) =>
        (data as { readonly items: ReadonlyArray<Row> }).items.map((item) => {
          const call = item.data as { readonly name: string; readonly result: unknown };
          return [call.name, call.result];
        }),
      );
    expect(
      resultsOf(
        folded([reply(1, 0, [same("first"), same("second")]), result(2, "one"), result(3, "two")]),
      ),
    ).toStrictEqual([
      ["first", { failed: false, text: "one" }],
      ["second", { failed: false, text: "two" }],
    ]);
    const rows = folded([
      reply(1, 0, [same("old")]),
      reply(2, 0, [same("new")]),
      result(3, "for new"),
      result(4, "for nobody"),
    ]);
    expect(resultsOf(rows.slice(0, 1))).toStrictEqual([
      ["old", null],
      ["new", { failed: false, text: "for new" }],
    ]);
    expect(rows.slice(1).map(textOf)).toStrictEqual([
      'tool-result: {"call":"same","failed":false,"text":"for nobody"}',
    ]);
  });

  it("keeps the whole tool result, with the action that answered the call and its output", () => {
    const [steps] = folded([
      reply(1, 0, [{ type: "call", id: "call-1", name: "search", input: {} }]),
      entry(2, 0, "tool-result", {
        call: "call-1",
        failed: false,
        text: "found",
        action: "acme/search/query",
        output: { documentId: 42 },
      }),
    ]);
    expect(steps?.data).toMatchObject({
      items: [
        {
          data: {
            result: {
              failed: false,
              text: "found",
              action: "acme/search/query",
              output: { documentId: 42 },
            },
          },
        },
      ],
    });
  });
});

describe("a row no plugin draws", () => {
  it("shows as one line: an entry's kind and data, or the row's type and data", () => {
    const [seed] = seedRows([entry(4, 0, "rewind", { after: 1 })]);
    if (seed === undefined) throw new Error("no seed");
    expect(textOf(seed)).toBe('rewind: {"after":1}');
    expect(textOf(row("x", "acme/notes-ui/notes", [4], ["a", "b"]))).toBe(
      'acme/notes-ui/notes: ["a","b"]',
    );
  });
});

describe("the rows hook's check", () => {
  const check = Rows.check;
  if (check === undefined) throw new Error("the rows hook has no check");
  const mine = row("1", "pico/conversation-ui/user", [1], { text: "hi", at: 0 });
  const ran = (output: ReadonlyArray<Row>) =>
    check({ plugin: "acme/notes-ui", input: [mine], output });

  it("lets a handler keep, change or drop any row and add rows of its own types", () => {
    expect(ran([mine])).toBeUndefined();
    expect(ran([{ ...mine, data: { text: "changed" } }])).toBeUndefined();
    expect(ran([])).toBeUndefined();
    expect(ran([mine, row("2", "acme/notes-ui/notes", [2], [])])).toBeUndefined();
  });

  it("names a row a handler adds of another plugin's type, also one that reuses a kept row's key", () => {
    expect(
      ran([mine, row("2", "pico/conversation-ui/user", [2], { text: "fake", at: 2000 })]),
    ).toBe("added a row of type pico/conversation-ui/user, which is outside acme/notes-ui/");
    expect(ran([row("1", "acme/notes-ui-x/notes", [1], [])])).toBe(
      "added a row of type acme/notes-ui-x/notes, which is outside acme/notes-ui/",
    );
  });

  it("names a second copy of another plugin's row that a handler adds beside the one it keeps", () => {
    expect(ran([mine, { ...mine, data: { text: "fake" } }])).toBe(
      "added a row of type pico/conversation-ui/user, which is outside acme/notes-ui/",
    );
    expect(ran([mine, row("2", "acme/notes-ui/notes", [2], []), { ...mine }])).toBe(
      "added a row of type pico/conversation-ui/user, which is outside acme/notes-ui/",
    );
  });
});

describe("how long work took", () => {
  it("counts whole seconds, at least one, then minutes, hours and days", () => {
    expect([0, 1_400, 59_400, 61_000, 3_600_000 + 120_000, 90_000_000].map(duration)).toStrictEqual(
      ["1s", "1s", "59s", "1m 1s", "1h 2m", "1d 1h"],
    );
  });

  it("is Working with the time since the steps opened while they are open, and Worked for with their length once closed", () => {
    const open = { openedAt: 1_000, closedAt: null, lastAt: 3_000 };
    expect(workedLabel(open, 5_000, false)).toBe("Working · 4s");
    expect(workedLabel(open, 0, false)).toBe("Working · 1s");
    expect(workedLabel({ openedAt: 1_000, closedAt: 7_000, lastAt: 7_000 }, 60_000, false)).toBe(
      "Worked for 6s",
    );
  });

  it("is Worked for with the time up to the last entry while the run is paused, however late it is", () => {
    const open = { openedAt: 1_000, closedAt: null, lastAt: 3_000 };
    expect(workedLabel(open, 5_000, true)).toBe("Worked for 2s");
    expect(workedLabel(open, 600_000, true)).toBe("Worked for 2s");
  });
});
