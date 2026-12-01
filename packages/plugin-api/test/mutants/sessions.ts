export default [
  {
    id: "Sessions.create no longer fails with ParentNotFound",
    file: "packages/plugin-api/src/services.ts",
    find: "}) => Effect.Effect<void, SessionExists | ParentNotFound>;",
    replace: "}) => Effect.Effect<void, SessionExists>;",
    catcher: { typecheck: "packages/plugin-api/test/examples.ts" },
  },
  {
    id: "Sessions.create no longer fails with SessionExists",
    file: "packages/plugin-api/src/services.ts",
    find: "}) => Effect.Effect<void, SessionExists | ParentNotFound>;",
    replace: "}) => Effect.Effect<void, ParentNotFound>;",
    catcher: { typecheck: "packages/plugin-api/test/examples.ts" },
  },
  {
    id: "Sessions.create may also fail with ActionFailed",
    file: "packages/plugin-api/src/services.ts",
    find: "}) => Effect.Effect<void, SessionExists | ParentNotFound>;",
    replace: "}) => Effect.Effect<void, SessionExists | ParentNotFound | ActionFailed>;",
    catcher: { typecheck: "packages/plugin-api/test/examples.ts" },
  },
  {
    id: "Sessions.send no longer fails with SessionNotFound",
    file: "packages/plugin-api/src/services.ts",
    find: ") => Effect.Effect<Seq, SessionNotFound>;",
    replace: ") => Effect.Effect<Seq>;",
    catcher: { typecheck: "packages/plugin-api/test/examples.ts" },
  },
  {
    id: "Sessions.send may also fail with ActionFailed",
    file: "packages/plugin-api/src/services.ts",
    find: ") => Effect.Effect<Seq, SessionNotFound>;",
    replace: ") => Effect.Effect<Seq, SessionNotFound | ActionFailed>;",
    catcher: { typecheck: "packages/plugin-api/test/examples.ts" },
  },
  {
    id: "SessionExists has another tag",
    file: "packages/plugin-api/src/services.ts",
    find: '>()("SessionExists", {',
    replace: '>()("SessionTaken", {',
    catcher: { typecheck: "packages/plugin-api/test/examples.ts" },
  },
  {
    id: "ParentNotFound has another tag",
    file: "packages/plugin-api/src/services.ts",
    find: '>()("ParentNotFound", {',
    replace: '>()("ParentMissing", {',
    catcher: { typecheck: "packages/plugin-api/test/examples.ts" },
  },
  {
    id: "SessionNotFound has another tag",
    file: "packages/plugin-api/src/services.ts",
    find: '>()("SessionNotFound", {',
    replace: '>()("SessionMissing", {',
    catcher: { typecheck: "packages/plugin-api/test/examples.ts" },
  },
  {
    id: "ParentNotFound.parent is named parentId",
    file: "packages/plugin-api/src/services.ts",
    find: `>()("ParentNotFound", {
  session: SessionId,
  parent: SessionId,`,
    replace: `>()("ParentNotFound", {
  session: SessionId,
  parentId: SessionId,`,
    catcher: { typecheck: "packages/plugin-api/test/examples.ts" },
  },
  {
    id: "the static Sessions.send turns its error into a defect",
    file: "packages/plugin-api/src/services.ts",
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
    file: "packages/plugin-api/src/services.ts",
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
    file: "packages/plugin-api/src/services.ts",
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
    file: "packages/plugin-api/src/services.ts",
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
    file: "packages/plugin-api/src/services.ts",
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
    file: "packages/plugin-api/src/services.ts",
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
    file: "packages/plugin-api/src/services.ts",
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
    file: "packages/plugin-api/src/services.ts",
    find: `>()("SessionExists", {
  session: SessionId,`,
    replace: `>()("SessionExists", {
  session: Schema.Union([SessionId, InputId]),`,
    also: [
      {
        find: 'import { type InputId, type Seq, SessionId } from "./ids.ts";',
        replace: 'import { InputId, type Seq, SessionId } from "./ids.ts";',
      },
    ],
    catcher: { typecheck: "packages/plugin-api/test/examples.ts" },
  },
  {
    id: "ParentNotFound.session is a SessionId or an InputId",
    file: "packages/plugin-api/src/services.ts",
    find: `>()("ParentNotFound", {
  session: SessionId,`,
    replace: `>()("ParentNotFound", {
  session: Schema.Union([SessionId, InputId]),`,
    also: [
      {
        find: 'import { type InputId, type Seq, SessionId } from "./ids.ts";',
        replace: 'import { InputId, type Seq, SessionId } from "./ids.ts";',
      },
    ],
    catcher: { typecheck: "packages/plugin-api/test/examples.ts" },
  },
  {
    id: "ParentNotFound.parent is a SessionId or an InputId",
    file: "packages/plugin-api/src/services.ts",
    find: `>()("ParentNotFound", {
  session: SessionId,
  parent: SessionId,`,
    replace: `>()("ParentNotFound", {
  session: SessionId,
  parent: Schema.Union([SessionId, InputId]),`,
    also: [
      {
        find: 'import { type InputId, type Seq, SessionId } from "./ids.ts";',
        replace: 'import { InputId, type Seq, SessionId } from "./ids.ts";',
      },
    ],
    catcher: { typecheck: "packages/plugin-api/test/examples.ts" },
  },
  {
    id: "SessionNotFound.session is a SessionId or an InputId",
    file: "packages/plugin-api/src/services.ts",
    find: `>()("SessionNotFound", {
  session: SessionId,`,
    replace: `>()("SessionNotFound", {
  session: Schema.Union([SessionId, InputId]),`,
    also: [
      {
        find: 'import { type InputId, type Seq, SessionId } from "./ids.ts";',
        replace: 'import { InputId, type Seq, SessionId } from "./ids.ts";',
      },
    ],
    catcher: { typecheck: "packages/plugin-api/test/examples.ts" },
  },
  {
    id: "Sessions.create may also fail with a look-alike SessionExists",
    file: "packages/plugin-api/src/services.ts",
    find: "}) => Effect.Effect<void, SessionExists | ParentNotFound>;",
    replace:
      '}) => Effect.Effect<void, SessionExists | ParentNotFound | { readonly _tag: "SessionExists"; readonly session: string }>;',
    catcher: { typecheck: "packages/plugin-api/test/examples.ts" },
  },
  {
    id: "Sessions.create may also fail with a look-alike ParentNotFound",
    file: "packages/plugin-api/src/services.ts",
    find: "}) => Effect.Effect<void, SessionExists | ParentNotFound>;",
    replace:
      '}) => Effect.Effect<void, SessionExists | ParentNotFound | { readonly _tag: "ParentNotFound"; readonly session: string; readonly parent: string }>;',
    catcher: { typecheck: "packages/plugin-api/test/examples.ts" },
  },
  {
    id: "Sessions.send may also fail with a look-alike SessionNotFound",
    file: "packages/plugin-api/src/services.ts",
    find: ") => Effect.Effect<Seq, SessionNotFound>;",
    replace:
      ') => Effect.Effect<Seq, SessionNotFound | { readonly _tag: "SessionNotFound"; readonly session: string }>;',
    catcher: { typecheck: "packages/plugin-api/test/examples.ts" },
  },
  {
    id: "only the static Sessions.create may also fail with a look-alike SessionExists",
    file: "packages/plugin-api/src/services.ts",
    find: "Sessions.use((sessions) => sessions.create(...args));",
    replace:
      'Sessions.use((sessions) => sessions.create(...args) as Effect.Effect<void, SessionExists | ParentNotFound | { readonly _tag: "SessionExists"; readonly session: string }>);',
    catcher: { typecheck: "packages/plugin-api/test/examples.ts" },
  },
  {
    id: "only the static Sessions.send may also fail with a look-alike SessionNotFound",
    file: "packages/plugin-api/src/services.ts",
    find: "Sessions.use((sessions) => sessions.send(...args));",
    replace:
      'Sessions.use((sessions) => sessions.send(...args) as Effect.Effect<Seq, SessionNotFound | { readonly _tag: "SessionNotFound"; readonly session: string }>);',
    catcher: { typecheck: "packages/plugin-api/test/examples.ts" },
  },
  {
    id: "the entry does not export SessionNotFound",
    file: "packages/plugin-api/src/index.ts",
    find: `  SessionNotFound,
`,
    replace: "",
    catcher: { typecheck: "packages/plugin-api/src/services.test.ts" },
  },
  {
    id: "the entry does not export ParentNotFound",
    file: "packages/plugin-api/src/index.ts",
    find: `  ParentNotFound,
`,
    replace: "",
    catcher: { typecheck: "packages/plugin-api/src/services.test.ts" },
  },
];
