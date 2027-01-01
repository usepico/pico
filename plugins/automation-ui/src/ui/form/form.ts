import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import * as Command from "effect/ui/Command";
import * as Component from "effect/ui/Component";
import * as Html from "effect/ui/html/Html";
import * as HtmlCommand from "effect/ui/html/HtmlCommand";
import { AutomationApi } from "@usepico/automation/api";
import { Daemon } from "@usepico/ui/client";
import { newUlid } from "@usepico/ulid";
import styles from "../automation.module.css";
import { isAway, isConnected } from "../connection.ts";
import { type LinkState, Registry } from "../data.ts";
import { check, draftsOf, fieldsOf, problemOf, wholeName } from "./fields.ts";
import { fieldView, focusOf, OptionRef } from "./field-view.ts";
import { Drafts, Events, Message } from "./message.ts";

class NewId extends Command.Service<NewId>()("pico/automation-ui/NewId", {
  success: Schema.String,
}) {}

class Start extends Command.Service<Start>()("pico/automation-ui/Start", {
  args: { id: Schema.String, automation: Schema.String, payload: Schema.Json },
  success: Message,
}) {}

export const noAutomation = "pico has no automation of this name any more.";
export const notConnected = "pico is not connected.";
export const expired = "pico cannot start this one again. Press Start to make a new execution.";

// Duplicate counts as started: the execution with this id is there.
const commands = Component.provide(
  Layer.mergeAll(
    NewId.toLayer(Effect.succeed(() => newUlid)),
    Start.toLayer(
      Daemon.useSync(
        (daemon) =>
          ({ id, automation, payload }) =>
            daemon.call(AutomationApi.actions.start, { id, automation, payload }).pipe(
              Effect.map((answer) => {
                switch (answer._tag) {
                  case "Started":
                  case "Duplicate":
                    return Message.Started({ id });
                  case "Expired":
                    return Message.Expired();
                  case "NoAutomation":
                    return Message.Failed({ text: noAutomation });
                  case "InvalidPayload":
                    return Message.Refused(problemOf(answer.message));
                }
              }),
              Effect.catch((failed) =>
                Effect.succeed(
                  Message.Failed({
                    text: failed._tag === "Offline" ? notConnected : failed.message,
                  }),
                ),
              ),
            ),
      ),
    ),
  ),
);

export const StartForm = Html.component({
  name: "StartForm",
  props: Schema.Struct({ automation: Schema.String, payload: Schema.NullOr(Schema.Json) }),
  model: Schema.Struct({
    drafts: Drafts,
    problems: Schema.Record(Schema.String, Schema.String),
    general: Schema.NullOr(Schema.String),
    // The id of the execution this form starts: made at the first press, kept while the same payload is
    // sent again, so that a retry after an answer that never came starts nothing twice.
    id: Schema.NullOr(Schema.String),
    sending: Schema.Boolean,
  }),
  message: Message,
  events: Events,
  queries: { registry: { query: Registry, args: () => ({}) } },
})
  .make({
    init: () => ({ drafts: {}, problems: {}, general: null, id: null, sending: false }),
    update: {
      Edited: ($, { name, draft }) =>
        $.evolve({
          drafts: (all) => ({ ...all, [name]: draft }),
          problems: () => ({}),
          general: () => null,
          id: () => null,
        }),
      Moved: ($, { name, option }) =>
        $.evolve({
          drafts: (all) => ({ ...all, [name]: option }),
          problems: () => ({}),
          general: () => null,
          id: () => null,
        }).run(HtmlCommand.focus(OptionRef.at(`${name}/${option}`), () => Component.noop)),
      Submitted: ($) => {
        const { model, props } = $;
        if (model.sending) return model;
        const registered = registeredOf($.queries.registry, props.automation);
        if (isAway($.queries.registry)) return model;
        if (registered === null) return $.evolve({ general: () => notConnected });
        const shape = fieldsOf(registered);
        const drafts = { ...draftsOf(shape, props.payload), ...model.drafts };
        const checked = check(shape, drafts, props.payload);
        if (checked._tag === "Invalid") {
          const first = shape.fields.find(({ name }) => name in checked.problems);
          const next = $.evolve({ problems: () => checked.problems, general: () => null });
          return first === undefined ? next : next.run(focusOf(first, drafts[first.name]));
        }
        return $.evolve({ problems: () => ({}), general: () => null, sending: () => true }).run(
          model.id === null
            ? NewId.make().pipe(
                Command.map((id) => Message.Identified({ id, payload: checked.payload })),
              )
            : Start.make({ id: model.id, automation: props.automation, payload: checked.payload }),
        );
      },
      Identified: ($, { id, payload }) =>
        $.evolve({ id: () => id }).run(Start.make({ id, automation: $.props.automation, payload })),
      Started: ($, { id }) =>
        $.evolve({ id: () => null, sending: () => false }).emit(Events.Started({ execution: id })),
      Expired: ($) => $.evolve({ id: () => null, sending: () => false, general: () => expired }),
      Refused: ($, { field, text }) => {
        const registered = registeredOf($.queries.registry, $.props.automation);
        const whole = registered !== null && fieldsOf(registered).whole;
        const name = field ?? (whole ? wholeName : null);
        return $.evolve({
          sending: () => false,
          problems: () => (name === null ? {} : { [name]: text }),
          general: () => (name === null ? text : null),
        });
      },
      Failed: ($, { text }) => $.evolve({ general: () => text, sending: () => false }),
      Cancelled: ($) => $.emit(Events.Closed()),
    },
    view: (h, model) => {
      const result = h.queries.registry;
      const registered = registeredOf(result, h.props.automation);
      const connected = isConnected(result);
      const shape = registered === null ? null : fieldsOf(registered);
      const defaults = shape === null ? {} : draftsOf(shape, h.props.payload);
      const named = new Set(shape?.fields.map(({ name }) => name));
      const stray = Object.entries(model.problems).filter(([name]) => !named.has(name));
      return h.form
        .class(styles.form)
        .attr("novalidate", "")
        .on("submit", Message.Submitted())
        .on("keydown", (press) => (press.key === "Escape" ? Message.Cancelled() : undefined))
        .children(
          shape === null
            ? h.p
                .class(styles.muted)
                .children(
                  AsyncResult.isInitial(result)
                    ? "Loading…"
                    : "pico has no automation of this name any more.",
                )
            : shape.fields.map((field, nth) =>
                fieldView(
                  h,
                  h.props.automation,
                  field,
                  field.name in model.drafts ? model.drafts[field.name] : defaults[field.name],
                  model.problems[field.name],
                  nth === 0,
                ),
              ),
          [
            ...stray.map(([, text]) => text),
            ...(model.general === null ? [] : [model.general]),
          ].map((text) => h.p.class(styles.problem).attr("role", "alert").children(text)),
          h.div.class(styles.actions).children(
            h.button
              .class(styles.button)
              .attr("type", "button")
              .on("click", Message.Cancelled())
              .children("Cancel"),
            h.button
              .class(styles.button, styles.main)
              .attrs({
                type: "submit",
                "data-testid": "automation-ui/start",
                "aria-disabled": model.sending || !connected ? "true" : "false",
              })
              .children(model.sending ? "Starting…" : "Start"),
          ),
        );
    },
  })
  .pipe(commands);

// The payload schema of the automation, when pico is there to start it.
const registeredOf = (result: AsyncResult.AsyncResult<LinkState, never>, automation: string) =>
  Option.getOrNull(
    Option.flatMap(AsyncResult.value(result), ({ automations }) =>
      Option.map(
        Option.fromNullishOr(automations.find(({ name }) => name === automation)),
        ({ payload }) => payload,
      ),
    ),
  );
