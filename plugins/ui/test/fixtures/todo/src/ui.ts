import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Command from "effect/ui/Command";
import * as Component from "effect/ui/Component";
import * as Mount from "effect/ui/Mount";
import * as Query from "effect/ui/Query";
import * as UiSchema from "effect/ui/UiSchema";
import * as Html from "effect/ui/html/Html";
import {
  Arrivals,
  Daemon,
  type DaemonFailed,
  Layout,
  TabPlace,
  UiPlugin,
} from "@usepico/ui/client";
import { Todo, TodoApi } from "./api.ts";
import { TodoEdit, TodoItem, TodoList } from "./features.ts";

// Unwatched, it closes its acme/todo/watch subscription at once, so a test sees when no tab shows it.
class Todos extends Query.StreamService<Todos>()("acme/todo/Todos", {
  success: Schema.Array(Todo),
  error: Schema.String,
  persist: true,
  idleTimeToLive: "0 millis",
}) {}

class AddTodo extends Command.Service<AddTodo>()("acme/todo/AddTodo", {
  args: { text: Schema.String },
  success: Schema.Int,
  error: Schema.String,
}) {}

const failedText = (failed: DaemonFailed) =>
  failed._tag === "Failed" ? failed.message : failed.reason;

const todos = Todos.toLayer(
  Daemon.useSync(
    (daemon) => () => daemon.subscribe(TodoApi.actions.watch, {}).pipe(Stream.mapError(failedText)),
  ),
);

const addTodo = AddTodo.toLayer(
  Daemon.useSync(
    (daemon) =>
      ({ text }: { readonly text: string }) =>
        daemon.call(TodoApi.actions.add, { text }).pipe(Effect.mapError(failedText)),
  ),
);

const ListMessage = UiSchema.TaggedEnum({
  Typed: { text: Schema.String },
  Submitted: {},
  Added: {},
  FailedAdd: { reason: Schema.String },
  ClickedTodo: { id: Schema.String },
});

const List = Html.component({
  name: "TodoList",
  props: TodoList.props,
  model: Schema.Struct({ draft: Schema.String, failure: Schema.NullOr(Schema.String) }),
  message: ListMessage,
  queries: { todos: { query: Todos, args: () => ({}) } },
}).make({
  init: () => ({ draft: "", failure: null }),
  update: {
    Typed: ($, { text }) => $.evolve({ draft: text }),
    Submitted: ($) =>
      $.run(
        AddTodo.make({ text: $.model.draft }).pipe(
          Command.match({
            onSuccess: () => ListMessage.Added(),
            onFailure: (reason) => ListMessage.FailedAdd({ reason }),
          }),
        ),
      ),
    Added: ($) => $.evolve({ draft: "", failure: null }),
    FailedAdd: ($, { reason }) => $.evolve({ failure: reason }),
    ClickedTodo: ($, { id }) => $.run(Layout.open(TodoItem, { id }, { where: "beside" })),
  },
  view: (h, model) =>
    h.section.attr("aria-label", "Todos").children(
      h.form.on("submit", ListMessage.Submitted()).children(
        h.input
          .attr("aria-label", "New todo")
          .value(model.draft)
          .on("input", ({ value }) => ListMessage.Typed({ text: value })),
        h.button.attr("type", "submit").children("Add"),
      ),
      model.failure !== null && h.p.attr("role", "alert").children(model.failure),
      AsyncResult.match(h.queries.todos, {
        onInitial: () => h.p("Loading…"),
        onFailure: () => h.p("The todos could not be loaded."),
        onSuccess: ({ value }) =>
          h.ul(
            value.map((todo) =>
              h.li
                .key(todo.id)
                .children(
                  h.button
                    .on("click", ListMessage.ClickedTodo({ id: todo.id }))
                    .children(todo.text),
                ),
            ),
          ),
      }),
    ),
});

const ItemMessage = UiSchema.TaggedEnum({
  ClickedEdit: {},
  ClickedNewSpace: {},
});

const textOf = (todos: ReadonlyArray<typeof Todo.Type>, id: string) =>
  todos.find((todo) => todo.id === id)?.text ?? `no todo ${id}`;

const encodePlace = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));

// Writes the last place the tab was given, as JSON, to the element it is mounted on, and the place the tab
// kept as data-kept. An "acme-keep" event on the element keeps its detail as the tab's place.
const Received = Mount.make(
  "acme/todo/Received",
  { args: {} },
  (element: {
    readonly setAttribute: (name: string, value: string) => void;
    readonly addEventListener: (
      type: string,
      listener: (event: CustomEvent<Schema.Json>) => void,
    ) => void;
  }) =>
    Effect.gen(function* () {
      const arrivals = yield* Arrivals;
      const place = yield* TabPlace;
      const services = yield* Effect.context<never>();
      const last = yield* place.last;
      if (last !== null) element.setAttribute("data-kept", encodePlace(last));
      element.addEventListener("acme-keep", (event) =>
        Effect.runSyncWith(services)(place.keep(event.detail)),
      );
      yield* Stream.runForEach(arrivals, (at) =>
        Effect.sync(() => element.setAttribute("data-received", encodePlace(at))),
      );
      return Component.noop;
    }).pipe(Effect.scoped),
);

const Item = Html.component({
  name: "TodoItem",
  props: TodoItem.props,
  model: Schema.Struct({}),
  message: ItemMessage,
  queries: { todos: { query: Todos, args: () => ({}) } },
}).make({
  init: () => ({}),
  update: {
    ClickedEdit: ($) => $.run(Layout.open(TodoEdit, { id: $.props.id }, { where: "replace" })),
    ClickedNewSpace: ($) => $.run(Layout.open(TodoItem, { id: $.props.id }, { where: "space" })),
  },
  view: (h) =>
    h.article.onMount(Received({})).children(
      AsyncResult.match(h.queries.todos, {
        onInitial: () => h.p("Loading…"),
        onFailure: () => h.p("The todos could not be loaded."),
        onSuccess: ({ value }) => h.p(textOf(value, h.props.id)),
      }),
      h.button.on("click", ItemMessage.ClickedEdit()).children("Edit here"),
      h.button.on("click", ItemMessage.ClickedNewSpace()).children("Open in a new Space"),
    ),
});

const EditMessage = UiSchema.TaggedEnum({ ClickedDone: {} });

const Edit = Html.component({
  name: "TodoEdit",
  props: TodoEdit.props,
  model: Schema.Struct({}),
  message: EditMessage,
  queries: { todos: { query: Todos, args: () => ({}) } },
}).make({
  init: () => ({}),
  update: {
    ClickedDone: ($) => $.run(Layout.open(TodoItem, { id: $.props.id }, { where: "replace" })),
  },
  view: (h) =>
    h.article.children(
      AsyncResult.match(h.queries.todos, {
        onInitial: () => h.p("Loading…"),
        onFailure: () => h.p("The todos could not be loaded."),
        onSuccess: ({ value }) => h.p(`Editing ${textOf(value, h.props.id)}`),
      }),
      h.button.on("click", EditMessage.ClickedDone()).children("Done"),
    ),
});

const TodoUi = UiPlugin.api("acme/todo", { features: [TodoList, TodoItem, TodoEdit] });

export default UiPlugin.define(TodoUi, {
  features: Layer.mergeAll(
    TodoList.toLayer(List),
    TodoItem.toLayer(Item),
    TodoEdit.toLayer(Edit),
  ).pipe(Layer.provideMerge(Layer.mergeAll(todos, addTodo))),
  tabs: [TodoList],
  sidebars: [TodoList],
});
