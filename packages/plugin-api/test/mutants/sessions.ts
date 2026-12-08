export default [
  {
    id: "Sessions.create no longer fails with ParentNotFound",
    file: "packages/plugin-api/src/sessions.ts",
    find: "}) => Effect.Effect<void, SessionExists | ParentNotFound>;",
    replace: "}) => Effect.Effect<void, SessionExists>;",
    catcher: {
      typecheck: "packages/plugin-api/test/examples.ts",
      line: "export const createErrors: Types.Equals<",
    },
  },
  {
    id: "Sessions.create no longer fails with SessionExists",
    file: "packages/plugin-api/src/sessions.ts",
    find: "}) => Effect.Effect<void, SessionExists | ParentNotFound>;",
    replace: "}) => Effect.Effect<void, ParentNotFound>;",
    catcher: {
      typecheck: "packages/plugin-api/test/examples.ts",
      line: "export const createErrors: Types.Equals<",
    },
  },
  {
    id: "Sessions.create may also fail with ActionFailed",
    file: "packages/plugin-api/src/sessions.ts",
    find: "}) => Effect.Effect<void, SessionExists | ParentNotFound>;",
    replace:
      '}) => Effect.Effect<void, SessionExists | ParentNotFound | import("./call.ts").ActionFailed>;',
    catcher: {
      typecheck: "packages/plugin-api/test/examples.ts",
      line: "export const createErrors: Types.Equals<",
    },
  },
  {
    id: "Sessions.send no longer fails with SessionNotFound",
    file: "packages/plugin-api/src/sessions.ts",
    find: ") => Effect.Effect<Seq, SessionNotFound | InputConflict>;",
    replace: ") => Effect.Effect<Seq, InputConflict>;",
    catcher: {
      typecheck: "packages/plugin-api/test/examples.ts",
      line: "export const sendErrors: Types.Equals<",
    },
  },
  {
    id: "Sessions.send may also fail with ActionFailed",
    file: "packages/plugin-api/src/sessions.ts",
    find: ") => Effect.Effect<Seq, SessionNotFound | InputConflict>;",
    replace:
      ') => Effect.Effect<Seq, SessionNotFound | InputConflict | import("./call.ts").ActionFailed>;',
    catcher: {
      typecheck: "packages/plugin-api/test/examples.ts",
      line: "export const sendErrors: Types.Equals<",
    },
  },
  {
    id: "SessionExists has another tag",
    file: "packages/plugin-api/src/sessions.ts",
    find: '>()("SessionExists", {',
    replace: '>()("SessionTaken", {',
    catcher: {
      typecheck: "packages/plugin-api/test/examples.ts",
      line: "SessionExists: ({ session }) =>",
    },
  },
  {
    id: "ParentNotFound has another tag",
    file: "packages/plugin-api/src/sessions.ts",
    find: '>()("ParentNotFound", {',
    replace: '>()("ParentMissing", {',
    catcher: {
      typecheck: "packages/plugin-api/test/examples.ts",
      line: "ParentNotFound: ({ session, parent: gone }) =>",
    },
  },
  {
    id: "SessionNotFound has another tag",
    file: "packages/plugin-api/src/sessions.ts",
    find: '>()("SessionNotFound", {',
    replace: '>()("SessionMissing", {',
    catcher: {
      typecheck: "packages/plugin-api/test/examples.ts",
      line: "SessionNotFound: ({ session }) =>",
    },
  },
  {
    id: "ParentNotFound.parent is named parentId",
    file: "packages/plugin-api/src/sessions.ts",
    find: `>()("ParentNotFound", {
  session: SessionId,
  parent: SessionId,`,
    replace: `>()("ParentNotFound", {
  session: SessionId,
  parentId: SessionId,`,
    catcher: {
      typecheck: "packages/plugin-api/test/examples.ts",
      line: 'export const parentNotFoundParent: Types.Equals<ParentNotFound["parent"], SessionId> = true;',
    },
  },
  {
    id: "the static Sessions.send turns its error into a defect",
    file: "packages/plugin-api/src/sessions.ts",
    find: "Sessions.use((sessions) => sessions.send(...args));",
    replace: "Sessions.use((sessions) => Effect.orDie(sessions.send(...args)));",
    also: [
      {
        find: 'import type * as Effect from "effect/Effect";',
        replace: 'import * as Effect from "effect/Effect";',
      },
    ],
    catcher: {
      test: "packages/plugin-api/src/services.test.ts",
      title: "answer through the implementations",
    },
  },
  {
    id: "the static Sessions.create turns ParentNotFound into SessionExists",
    file: "packages/plugin-api/src/sessions.ts",
    find: "Sessions.use((sessions) => sessions.create(...args));",
    replace:
      'Sessions.use((sessions) => sessions.create(...args).pipe(Effect.mapError((error) => error._tag === "ParentNotFound" ? new SessionExists({ session: error.session }) : error)));',
    also: [
      {
        find: 'import type * as Effect from "effect/Effect";',
        replace: 'import * as Effect from "effect/Effect";',
      },
    ],
    catcher: {
      test: "packages/plugin-api/src/services.test.ts",
      title: "answer through the implementations",
    },
  },
  {
    id: "the static Sessions.create swaps ParentNotFound's session and parent",
    file: "packages/plugin-api/src/sessions.ts",
    find: "Sessions.use((sessions) => sessions.create(...args));",
    replace:
      'Sessions.use((sessions) => sessions.create(...args).pipe(Effect.mapError((error) => error._tag === "ParentNotFound" ? new ParentNotFound({ session: error.parent, parent: error.session }) : error)));',
    also: [
      {
        find: 'import type * as Effect from "effect/Effect";',
        replace: 'import * as Effect from "effect/Effect";',
      },
    ],
    catcher: {
      test: "packages/plugin-api/src/services.test.ts",
      title: "answer through the implementations",
    },
  },
  {
    id: "SessionExists.session decodes any string",
    file: "packages/plugin-api/src/sessions.ts",
    find: `>()("SessionExists", {
  session: SessionId,`,
    replace: `>()("SessionExists", {
  session: Schema.String,`,
    catcher: {
      test: "packages/plugin-api/src/services.test.ts",
      title: "reject SessionExists.session that is not a ULID",
    },
  },
  {
    id: "ParentNotFound.session decodes any string",
    file: "packages/plugin-api/src/sessions.ts",
    find: `>()("ParentNotFound", {
  session: SessionId,`,
    replace: `>()("ParentNotFound", {
  session: Schema.String,`,
    catcher: {
      test: "packages/plugin-api/src/services.test.ts",
      title: "reject ParentNotFound.session that is not a ULID",
    },
  },
  {
    id: "ParentNotFound.parent decodes any string",
    file: "packages/plugin-api/src/sessions.ts",
    find: `>()("ParentNotFound", {
  session: SessionId,
  parent: SessionId,`,
    replace: `>()("ParentNotFound", {
  session: SessionId,
  parent: Schema.String,`,
    catcher: {
      test: "packages/plugin-api/src/services.test.ts",
      title: "reject ParentNotFound.parent that is not a ULID",
    },
  },
  {
    id: "SessionNotFound.session decodes any string",
    file: "packages/plugin-api/src/sessions.ts",
    find: `>()("SessionNotFound", {
  session: SessionId,`,
    replace: `>()("SessionNotFound", {
  session: Schema.String,`,
    catcher: {
      test: "packages/plugin-api/src/services.test.ts",
      title: "reject SessionNotFound.session that is not a ULID",
    },
  },
  {
    id: "SessionExists.session is a SessionId or an InputId",
    file: "packages/plugin-api/src/sessions.ts",
    find: `>()("SessionExists", {
  session: SessionId,`,
    replace: `>()("SessionExists", {
  session: Schema.Union([SessionId, InputId]),`,
    catcher: {
      typecheck: "packages/plugin-api/test/examples.ts",
      line: 'export const sessionExistsSession: Types.Equals<SessionExists["session"], SessionId> = true;',
    },
  },
  {
    id: "ParentNotFound.session is a SessionId or an InputId",
    file: "packages/plugin-api/src/sessions.ts",
    find: `>()("ParentNotFound", {
  session: SessionId,`,
    replace: `>()("ParentNotFound", {
  session: Schema.Union([SessionId, InputId]),`,
    catcher: {
      typecheck: "packages/plugin-api/test/examples.ts",
      line: 'export const parentNotFoundSession: Types.Equals<ParentNotFound["session"], SessionId> = true;',
    },
  },
  {
    id: "ParentNotFound.parent is a SessionId or an InputId",
    file: "packages/plugin-api/src/sessions.ts",
    find: `>()("ParentNotFound", {
  session: SessionId,
  parent: SessionId,`,
    replace: `>()("ParentNotFound", {
  session: SessionId,
  parent: Schema.Union([SessionId, InputId]),`,
    catcher: {
      typecheck: "packages/plugin-api/test/examples.ts",
      line: 'export const parentNotFoundParent: Types.Equals<ParentNotFound["parent"], SessionId> = true;',
    },
  },
  {
    id: "SessionNotFound.session is a SessionId or an InputId",
    file: "packages/plugin-api/src/sessions.ts",
    find: `>()("SessionNotFound", {
  session: SessionId,`,
    replace: `>()("SessionNotFound", {
  session: Schema.Union([SessionId, InputId]),`,
    catcher: {
      typecheck: "packages/plugin-api/test/examples.ts",
      line: 'export const sessionNotFoundSession: Types.Equals<SessionNotFound["session"], SessionId> = true;',
    },
  },
  {
    id: "Sessions.create may also fail with a look-alike SessionExists",
    file: "packages/plugin-api/src/sessions.ts",
    find: "}) => Effect.Effect<void, SessionExists | ParentNotFound>;",
    replace:
      '}) => Effect.Effect<void, SessionExists | ParentNotFound | { readonly _tag: "SessionExists"; readonly session: string }>;',
    catcher: {
      typecheck: "packages/plugin-api/test/examples.ts",
      line: "export const createErrors: Types.Equals<",
    },
  },
  {
    id: "Sessions.create may also fail with a look-alike ParentNotFound",
    file: "packages/plugin-api/src/sessions.ts",
    find: "}) => Effect.Effect<void, SessionExists | ParentNotFound>;",
    replace:
      '}) => Effect.Effect<void, SessionExists | ParentNotFound | { readonly _tag: "ParentNotFound"; readonly session: string; readonly parent: string }>;',
    catcher: {
      typecheck: "packages/plugin-api/test/examples.ts",
      line: "export const createErrors: Types.Equals<",
    },
  },
  {
    id: "Sessions.send may also fail with a look-alike SessionNotFound",
    file: "packages/plugin-api/src/sessions.ts",
    find: ") => Effect.Effect<Seq, SessionNotFound | InputConflict>;",
    replace:
      ') => Effect.Effect<Seq, SessionNotFound | InputConflict | { readonly _tag: "SessionNotFound"; readonly session: string }>;',
    catcher: {
      typecheck: "packages/plugin-api/test/examples.ts",
      line: "export const sendErrors: Types.Equals<",
    },
  },
  {
    id: "only the static Sessions.create may also fail with a look-alike SessionExists",
    file: "packages/plugin-api/src/sessions.ts",
    find: "Sessions.use((sessions) => sessions.create(...args));",
    replace:
      'Sessions.use((sessions) => sessions.create(...args) as Effect.Effect<void, SessionExists | ParentNotFound | { readonly _tag: "SessionExists"; readonly session: string }>);',
    catcher: {
      typecheck: "packages/plugin-api/test/examples.ts",
      line: "export const createErrors: Types.Equals<",
    },
  },
  {
    id: "only the static Sessions.send may also fail with a look-alike SessionNotFound",
    file: "packages/plugin-api/src/sessions.ts",
    find: "Sessions.use((sessions) => sessions.send(...args));",
    replace:
      'Sessions.use((sessions) => sessions.send(...args) as Effect.Effect<Seq, SessionNotFound | InputConflict | { readonly _tag: "SessionNotFound"; readonly session: string }>);',
    catcher: {
      typecheck: "packages/plugin-api/test/examples.ts",
      line: "export const sendErrors: Types.Equals<",
    },
  },
  {
    id: "the entry does not export SessionNotFound",
    file: "packages/plugin-api/src/index.ts",
    find: "  SessionNotFound,\n  Sessions,\n",
    replace: "  Sessions,\n",
    catcher: { typecheck: "packages/plugin-api/src/services.test.ts", line: "SessionNotFound," },
  },
  {
    id: "the entry does not export ParentNotFound",
    file: "packages/plugin-api/src/index.ts",
    find: "  ParentNotFound,\n  SessionExists,\n",
    replace: "  SessionExists,\n",
    catcher: { typecheck: "packages/plugin-api/src/services.test.ts", line: "ParentNotFound," },
  },
  {
    id: "NotDescendant has another tag",
    file: "packages/plugin-api/src/sessions.ts",
    find: '>()("NotDescendant", {',
    replace: '>()("NotAChild", {',
    catcher: {
      typecheck: "packages/plugin-api/test/examples.ts",
      line: 'Effect.catchTag("NotDescendant", ({ session, caller }) =>',
    },
  },
  {
    id: "NotDescendant.caller is named by",
    file: "packages/plugin-api/src/sessions.ts",
    find: "  session: SessionId,\n  caller: SessionId,",
    replace: "  session: SessionId,\n  by: SessionId,",
    catcher: {
      typecheck: "packages/plugin-api/test/examples.ts",
      line: 'export const notDescendantCaller: Types.Equals<NotDescendant["caller"], SessionId> = true;',
    },
  },
  {
    id: "NotDescendant.session decodes any string",
    file: "packages/plugin-api/src/sessions.ts",
    find: '>()("NotDescendant", {\n  session: SessionId,',
    replace: '>()("NotDescendant", {\n  session: Schema.String,',
    catcher: {
      test: "packages/plugin-api/src/services.test.ts",
      title: "reject NotDescendant.session that is not a ULID",
    },
  },
  {
    id: "NotDescendant.caller decodes any string",
    file: "packages/plugin-api/src/sessions.ts",
    find: "  caller: SessionId,",
    replace: "  caller: Schema.String,",
    catcher: {
      test: "packages/plugin-api/src/services.test.ts",
      title: "reject NotDescendant.caller that is not a ULID",
    },
  },
  {
    id: "Sessions.interrupt no longer fails with NotDescendant",
    file: "packages/plugin-api/src/sessions.ts",
    find: "  ) => Effect.Effect<void, NotDescendant>;\n  readonly delete",
    replace: "  ) => Effect.Effect<void>;\n  readonly delete",
    catcher: {
      typecheck: "packages/plugin-api/test/examples.ts",
      line: "export const interruptErrors: Types.Equals<",
    },
  },
  {
    id: "Sessions.delete no longer fails with NotDescendant",
    file: "packages/plugin-api/src/sessions.ts",
    find: "readonly delete: (session: SessionId) => Effect.Effect<void, NotDescendant>;",
    replace: "readonly delete: (session: SessionId) => Effect.Effect<void>;",
    catcher: {
      typecheck: "packages/plugin-api/test/examples.ts",
      line: "export const deleteErrors: Types.Equals<",
    },
  },
  {
    id: "Sessions.interrupt takes no children option",
    file: "packages/plugin-api/src/sessions.ts",
    find: "    options?: { readonly children?: boolean },\n",
    replace: "",
    catcher: {
      typecheck: "packages/plugin-api/test/examples.ts",
      line: "export const stopChild: Effect.Effect<void, never, Sessions> = Sessions.interrupt(child, {",
    },
  },
  {
    id: "the entry does not export NotDescendant",
    file: "packages/plugin-api/src/index.ts",
    find: "  NotDescendant,\n",
    replace: "",
    catcher: { typecheck: "packages/plugin-api/src/services.test.ts", line: "NotDescendant," },
  },
  {
    id: "Sessions.send no longer fails with InputConflict",
    file: "packages/plugin-api/src/sessions.ts",
    find: ") => Effect.Effect<Seq, SessionNotFound | InputConflict>;",
    replace: ") => Effect.Effect<Seq, SessionNotFound>;",
    catcher: {
      typecheck: "packages/plugin-api/test/examples.ts",
      line: "export const sendErrors: Types.Equals<",
    },
  },
  {
    id: "InputConflict has another tag",
    file: "packages/plugin-api/src/sessions.ts",
    find: '>()("InputConflict", {',
    replace: '>()("InputReused", {',
    catcher: {
      typecheck: "packages/plugin-api/test/examples.ts",
      line: "InputConflict: ({ session, input }) =>",
    },
  },
  {
    id: "InputConflict.input is named id",
    file: "packages/plugin-api/src/sessions.ts",
    find: "  session: SessionId,\n  input: InputId,",
    replace: "  session: SessionId,\n  id: InputId,",
    catcher: {
      typecheck: "packages/plugin-api/test/examples.ts",
      line: 'export const inputConflictInput: Types.Equals<InputConflict["input"], InputId> = true;',
    },
  },
  {
    id: "InputConflict.session decodes any string",
    file: "packages/plugin-api/src/sessions.ts",
    find: '>()("InputConflict", {\n  session: SessionId,',
    replace: '>()("InputConflict", {\n  session: Schema.String,',
    catcher: {
      test: "packages/plugin-api/src/services.test.ts",
      title: "reject InputConflict.session that is not a ULID",
    },
  },
  {
    id: "InputConflict.input decodes any string",
    file: "packages/plugin-api/src/sessions.ts",
    find: "  input: InputId,",
    replace: "  input: Schema.String,",
    catcher: {
      test: "packages/plugin-api/src/services.test.ts",
      title: "reject InputConflict.input that is not a ULID",
    },
  },
  {
    id: "the entry does not export InputConflict",
    file: "packages/plugin-api/src/index.ts",
    find: "  InputConflict,\n",
    replace: "",
    catcher: { typecheck: "packages/plugin-api/src/services.test.ts", line: "InputConflict," },
  },
];
