import type * as JsonSchema from "effect/JsonSchema";
import type { Message, ModelRef } from "./content.ts";
import type { ActionName, PluginId, SessionId } from "./ids.ts";

export interface ActionSpec {
  readonly name: ActionName;
  readonly description: string;
  readonly input: JsonSchema.JsonSchema;
  readonly expose: "eager" | "deferred";
}

export interface Context {
  readonly session: { readonly id: SessionId; readonly parent?: SessionId; readonly cwd: string };
  readonly model?: ModelRef;
  readonly system: ReadonlyArray<{ readonly key: string; readonly text: string }>;
  readonly actions: ReadonlyArray<ActionSpec>;
  readonly messages: ReadonlyArray<Message>;
  readonly state: { readonly [plugin: PluginId]: unknown };
}
