import type * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import type * as Workflow from "effect/workflow/Workflow";
import type * as WorkflowEngine from "effect/workflow/WorkflowEngine";
import type { Slots } from "./slots.ts";

export type PlainSchema = Schema.Codec<unknown, unknown>;
export type PayloadSchema = Workflow.AnyStructSchema & Schema.Codec<object, unknown>;
export type AnyWorkflow = Workflow.Workflow<string, PayloadSchema, PlainSchema, PlainSchema>;
export type EngineServices =
  | WorkflowEngine.WorkflowEngine
  | WorkflowEngine.WorkflowInstance
  | Slots
  | Scope.Scope;

export interface CronEntry {
  readonly expression: string;
  readonly payload: (at: Date) => object;
}

export type Crons = () => Effect.Effect<ReadonlyArray<CronEntry>, unknown>;

type Run = (payload: object, execution: string) => Effect.Effect<unknown, unknown, EngineServices>;

// Effect's brand, a string that every copy of effect shares. Workflow.make has checked the rest.
const brand: keyof AnyWorkflow = "~effect/workflow/Workflow";
const isWorkflow = (value: unknown): value is AnyWorkflow => Predicate.hasProperty(value, brand);

export const Registration = Schema.Struct({
  workflow: Schema.declare(isWorkflow),
  run: Schema.declare((value): value is Run => Predicate.isFunction(value)),
  description: Schema.String,
  label: Schema.optionalKey(
    Schema.declare((value): value is (payload: object) => unknown => Predicate.isFunction(value)),
  ),
  crons: Schema.optionalKey(
    Schema.declare((value): value is Crons => Predicate.isFunction(value)),
  ),
  cronsOn: Schema.Boolean,
});
export type Registration = typeof Registration.Type;
