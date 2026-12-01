import type { ActionSpec } from "./action.ts";
import type { Message } from "./content.ts";
import type { PluginId, SessionId } from "./ids.ts";
import type { ModelRef } from "./model.ts";

export interface Context {
  readonly session: { readonly id: SessionId; readonly parent?: SessionId; readonly cwd: string };
  readonly model?: ModelRef;
  readonly system: ReadonlyArray<{ readonly key: string; readonly text: string }>;
  readonly actions: ReadonlyArray<ActionSpec>;
  readonly messages: ReadonlyArray<Message>;
  readonly state: { readonly [plugin: PluginId]: unknown };
}
