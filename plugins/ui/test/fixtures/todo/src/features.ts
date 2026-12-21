import * as Schema from "effect/Schema";
import * as Feature from "effect/ui/Feature";

export class TodoList extends Feature.Service<TodoList>()("acme/todo/list", {
  props: Schema.Struct({}),
}) {}

export class TodoItem extends Feature.Service<TodoItem>()("acme/todo/item", {
  props: Schema.Struct({ id: Schema.String }),
}) {}
