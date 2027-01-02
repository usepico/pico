import { describe, expect, it } from "@effect/vitest";
import { render } from "pele";
import * as Effect from "effect/Effect";
import {
  answer,
  asMermaid,
  nextRequest,
  R1,
  runEnds,
  scriptedModels,
  start,
  text,
  until,
} from "../test/mermaid.ts";

// The system text of the request a repair sends.
const repairSystem = Effect.gen(function* () {
  const models = yield* scriptedModels;
  const request = yield* asMermaid(
    models,
    Effect.gen(function* () {
      yield* start();
      yield* answer(models, text("```mermaid\nflowchart TD\n  A[send (retry)] --> B\n```"));
      const sent = yield* nextRequest(models);
      yield* Effect.forkChild(until(R1, runEnds(1)));
      return sent;
    }),
  );
  return (request.input.system ?? []).join("\n");
}).pipe(Effect.scoped);

const draws = (text: string) => {
  try {
    render(text, { links: false, images: false });
    return true;
  } catch {
    return false;
  }
};

// Each rule of the prompt: the snippet it shows, a diagram that uses it and draws, and the same diagram
// written without the rule, which pele refuses.
const rules = [
  {
    snippet: 'A["send (retry)"]',
    good: 'flowchart TD\n  A["send (retry)"] --> B',
    bad: "flowchart TD\n  A[send (retry)] --> B",
  },
  {
    snippet: 'A -->|"no (404)"| B',
    good: 'flowchart TD\n  A -->|"no (404)"| B',
    bad: "flowchart TD\n  A -->|no (404)| B",
  },
  {
    snippet: 'C{"a|b"}',
    good: 'flowchart TD\n  A --> C{"a|b"}',
    bad: "flowchart TD\n  A --> C{a|b}",
  },
  {
    snippet: 'endNode["end"]',
    good: 'flowchart TD\n  A -->|yes| endNode["end"]\n  endNode --> A',
    bad: "flowchart TD\n  A -->|yes| end\n  end --> A",
  },
  {
    snippet: "A->>B: merge #35;12",
    good: "sequenceDiagram\n  A->>B: merge #35;12 and #59; more",
    bad: "sequenceDiagram\n  A->>B: merge #35;12 and ; more",
  },
  {
    snippet: 'state "Waiting for user" as waiting_for_user',
    good: 'stateDiagram-v2\n  state "Waiting for user" as waiting_for_user\n  [*] --> waiting_for_user\n  waiting_for_user --> Running: user answers\n  Running --> waiting_for_user',
    bad: 'stateDiagram-v2\n  state "Waiting for user" as waiting_for_user\n  [*] --> waiting_for_user\n  waiting_for_user --> Running: user answers\n  Running --> waiting-for-user',
  },
  {
    snippet: 'commit id: "fix" tag: "v1"',
    good: 'gitGraph\n  commit id: "fix" tag: "v1"',
    bad: "gitGraph\n  commit id: fix tag: v1",
  },
  {
    snippet: "2027-01-20",
    good: "gantt\n  dateFormat YYYY-MM-DD\n  section A\n  Task :a1, 2027-01-20, 5d",
    bad: "gantt\n  dateFormat YYYY-MM-DD\n  section A\n  Task :a1, 20/01/2027, 5d",
  },
  {
    snippet: 'curve a["Team A"]{4, 3, 5}',
    good: 'radar-beta\n  axis x["S"], y["C"], z["R"]\n  curve a["Team A"]{4, 3, 5}',
    bad: 'radar-beta\n  axis x["S"], y["C"], z["R"]\n  curve a["Team A"] 4, 3, 5',
  },
  {
    snippet: '"core": 30',
    good: 'treemap-beta\n"Repo"\n    "src"\n        "core": 30',
    bad: 'treemap-beta\n"Repo"\n    "src":\n        "core": 30',
  },
];

describe("the repair prompt", () => {
  it.effect(
    "tells the model to answer unchanged a diagram that cannot draw without an invented value",
    () =>
      Effect.gen(function* () {
        expect(yield* repairSystem).toContain(
          "Never invent a value, name or date. When the diagram cannot draw without a different one, answer it unchanged.",
        );
      }),
  );
});

describe("the repair prompt", () => {
  for (const rule of rules)
    it.effect(
      `has its ${JSON.stringify(rule.snippet)} rule draw with pele and the text without it fail`,
      () =>
        Effect.gen(function* () {
          expect(yield* repairSystem).toContain(rule.snippet);
          expect(draws(rule.good)).toBe(true);
          expect(draws(rule.bad)).toBe(false);
        }),
    );
});
