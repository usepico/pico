import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { render } from "pele";
import { completion } from "@usepico/completion";
import { jobs } from "@usepico/jobs";
import { type KernelOptions, tempDir, withKernel } from "@usepico/kernel/testing";
import { ActionFailed, Actions, Hooks, Plugin } from "@usepico/kernel-api";
import { loop } from "@usepico/loop";
import { InputId, LoopApi } from "@usepico/loop/api";
import { MermaidUiApi } from "@usepico/mermaid-ui/api";
import { scriptedModels } from "@usepico/models/testing";
import { sessions } from "@usepico/sessions";
import { parsing } from "../test/mermaid.ts";
import { settingsMount } from "@usepico/settings/testing";
import { SessionsApi } from "@usepico/sessions/api";
import { tools } from "@usepico/tools";
import { transcript } from "@usepico/transcript";
import { SessionId } from "@usepico/transcript/api";
import { mermaid } from "./index.ts";

const R1 = SessionId.make("01KDVDNA006WS0A7AS7VS1T4TR");
const I1 = InputId.make("01KDVDNAZ9GMVY4WD7SY5WWXHK");

const expected = [
  "# Diagrams",
  "A ```mermaid fence in your reply is drawn as a diagram. Use only these types, unless the user asks for another by name: `flowchart`, `sequenceDiagram`, `stateDiagram-v2`, `gantt`, `gitGraph`, `architecture-beta`, `block-beta`, `quadrantChart`, `sankey-beta`, `radar-beta`, `treemap-beta`.",
  'Draw how tables or types relate as a flowchart with the relation in words: `users -->|"one user, many posts"| posts`.',
  "In a `sequenceDiagram`, `#` starts a comment: write it as `#35;`, as in `A->>B: merge #35;12`.",
].join("\n");

const standIn = Plugin.define(MermaidUiApi, { setup: () => Effect.succeed({}) });

const systemOf = (session: SessionId) =>
  Effect.flatMap(Actions.call(LoopApi.actions.render, { session }), (rendered) =>
    "system" in rendered ? Effect.succeed(rendered.system) : Effect.die(rendered),
  );

const diagramsIn = (parts: ReadonlyArray<string>) =>
  parts.filter((part) => part.startsWith("# Diagrams"));

// Starts R1, its child and the child's child, and renders each, with the given pico/sessions plugin or none.
const rendered = (
  sessionsPlugin: typeof sessions | undefined,
  handlers?: KernelOptions["handlers"],
) =>
  Effect.gen(function* () {
    const dir = yield* tempDir;
    const models = yield* scriptedModels;
    return yield* withKernel(
      [
        settingsMount,
        ["transcript", transcript],
        ["models", models.definition],
        ["completion", completion],
        ["loop", loop],
        ["tools", tools],
        ["jobs", jobs],
        ...(sessionsPlugin === undefined ? [] : [["sessions", sessionsPlugin] as const]),
        ["markdown-ui", parsing],
        ["mermaid-ui", standIn],
        ["mermaid", mermaid],
      ],
      Effect.gen(function* () {
        const model = { provider: "anthropic", model: "claude-opus-9", effort: "high" } as const;
        yield* Actions.call(LoopApi.actions.create, { id: R1, cwd: dir, model });
        yield* Actions.call(LoopApi.actions.send, { session: R1, id: I1, text: "hi" });
        const root = [yield* systemOf(R1), yield* systemOf(R1)] as const;
        if (sessionsPlugin === undefined) return { root };
        const spawn = (session: SessionId) =>
          Effect.gen(function* () {
            const spawned = yield* Actions.call(SessionsApi.actions.spawn, {
              prompt: "Say ok",
              cwd: dir,
              session,
            });
            if (spawned._tag !== "Spawned") return yield* Effect.die(spawned._tag);
            return spawned.session;
          });
        const child = yield* spawn(R1);
        const grandchild = yield* spawn(child);
        return { root, child: yield* systemOf(child), grandchild: yield* systemOf(grandchild) };
      }),
      { dir, ...(handlers === undefined ? {} : { handlers }) },
    );
  }).pipe(Effect.scoped);

describe("pico/mermaid", () => {
  it.effect(
    "puts the diagrams text once in a root session's request, the same in two requests, and in no request of its child or grandchild",
    () =>
      Effect.gen(function* () {
        const { root, child, grandchild } = yield* rendered(sessions);
        expect(root.map(diagramsIn)).toStrictEqual([[expected], [expected]]);
        expect(diagramsIn(child ?? [])).toStrictEqual([]);
        expect(diagramsIn(grandchild ?? [])).toStrictEqual([]);
      }),
  );

  it.effect(
    "puts the text after the deferred tools and before the user's instructions, which sit at priorities 300 and 400",
    () =>
      Effect.gen(function* () {
        const { root } = yield* rendered(
          undefined,
          Hooks.on(
            LoopApi.hooks.request,
            (request) =>
              Effect.succeed({
                ...request,
                system: [
                  ...request.system,
                  { priority: 300, text: "deferred tools" },
                  { priority: 350, text: "tie" },
                  { priority: 400, text: "instructions" },
                ],
              }),
            { stage: "init" },
          ),
        );
        expect(root[0].map((part) => part.slice(0, 10))).toStrictEqual([
          "deferred t",
          "tie",
          "# Diagrams",
          "instructio",
        ]);
      }),
  );

  it.effect("shows a relation statement that pele draws under flowchart TD with its label", () =>
    Effect.gen(function* () {
      const { root } = yield* rendered(undefined);
      const statement = /`(users -->\|"[^"]+"\| posts)`/u.exec(diagramsIn(root[0])[0] ?? "")?.[1];
      expect(statement).toBeDefined();
      expect(render(`flowchart TD\n  ${statement}`).svg).toContain("one user, many posts");
    }),
  );

  it.effect("shows a sequenceDiagram statement that pele draws with merge #12", () =>
    Effect.gen(function* () {
      const { root } = yield* rendered(undefined);
      const statement = /`(A->>B: [^`]+)`/u.exec(diagramsIn(root[0])[0] ?? "")?.[1];
      expect(statement).toBeDefined();
      expect(render(`sequenceDiagram\n  ${statement}`).svg).toContain("merge #12");
    }),
  );

  it.effect("puts the text in every session while pico/sessions is off", () =>
    Effect.gen(function* () {
      const { root } = yield* rendered(undefined);
      expect(root.map(diagramsIn)).toStrictEqual([[expected], [expected]]);
    }),
  );

  it.effect(
    "leaves the text out when pico/sessions cannot say whether the session is a child",
    () =>
      Effect.gen(function* () {
        const failing: typeof sessions = {
          ...sessions,
          setup: () =>
            Effect.map(sessions.setup(), (handlers) => ({
              ...handlers,
              parent: { run: () => ActionFailed.failed("sessions.db is locked") },
            })),
        };
        const { root } = yield* rendered(failing);
        expect(root.flatMap(diagramsIn)).toStrictEqual([]);
      }),
  );
});
