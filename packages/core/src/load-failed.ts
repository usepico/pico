import * as Schema from "effect/Schema";
import { ActionName, PluginId } from "@pico/plugin-api";

export class DuplicatePlugin extends Schema.TaggedError<
  DuplicatePlugin,
  { readonly brand: unique symbol }
>()("DuplicatePlugin", {
  plugin: PluginId,
}) {
  override get message() {
    return `${this.plugin} is enabled twice`;
  }
}

export class DuplicateAction extends Schema.TaggedError<
  DuplicateAction,
  { readonly brand: unique symbol }
>()("DuplicateAction", {
  action: ActionName,
  plugins: Schema.Tuple([PluginId, PluginId]),
}) {
  override get message() {
    return `${this.action} is defined by both ${this.plugins[0]} and ${this.plugins[1]}`;
  }
}

export class MissingRequirement extends Schema.TaggedError<
  MissingRequirement,
  { readonly brand: unique symbol }
>()("MissingRequirement", {
  plugin: PluginId,
  requires: PluginId,
}) {
  override get message() {
    return `${this.plugin} requires ${this.requires}, which is not enabled`;
  }
}

export class RequiresCycle extends Schema.TaggedError<
  RequiresCycle,
  { readonly brand: unique symbol }
>()("RequiresCycle", {
  plugins: Schema.Array(PluginId),
}) {
  override get message() {
    return `requires form a cycle: ${[...this.plugins, this.plugins[0]].join(" requires ")}`;
  }
}

export class SetupFailed extends Schema.TaggedError<
  SetupFailed,
  { readonly brand: unique symbol }
>()("SetupFailed", {
  plugin: PluginId,
  error: Schema.Defect(),
}) {
  override get message() {
    return `${this.plugin} failed its setup: ${this.error instanceof Error ? this.error.message : String(this.error)}`;
  }
}

export class HookOrder extends Schema.TaggedError<HookOrder, { readonly brand: unique symbol }>()(
  "HookOrder",
  {
    hook: Schema.Literal("action.call"),
    conflict: Schema.Literals(["cycle", "group"]),
    plugins: Schema.Array(PluginId),
  },
) {
  override get message() {
    return this.conflict === "cycle"
      ? `the ${this.hook} handlers of ${this.plugins.join(", ")} order each other in a cycle`
      : `the ${this.hook} handlers of ${this.plugins.join(", ")} ask for an order their groups ("*") contradict`;
  }
}

export class LoadFailed extends Schema.TaggedError<LoadFailed, { readonly brand: unique symbol }>()(
  "LoadFailed",
  {
    reason: Schema.Union([
      DuplicatePlugin,
      DuplicateAction,
      MissingRequirement,
      RequiresCycle,
      SetupFailed,
      HookOrder,
    ]),
  },
) {
  override get message() {
    return this.reason.message;
  }
}
