import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Command from "effect/ui/Command";
import * as UiSchema from "effect/ui/UiSchema";
import * as Html from "effect/ui/html/Html";
import * as HtmlCommand from "effect/ui/html/HtmlCommand";
import * as Component from "effect/ui/Component";
import * as Dialog from "effect/ui/kit/Dialog";
import { Daemon, FolderDialog } from "@usepico/ui/client";
import { WorkspaceId, WorkspacesApi } from "@usepico/workspaces/api";
import { EditWorkspace, EditWorkspaceEvent } from "../api.ts";
import styles from "./dialog.module.css";
import { reasonOf } from "./menu-commands.ts";

const { fields } = WorkspacesApi.actions.create.input;
const decodeName = Schema.decodeUnknownOption(fields.name);
const decodeProjects = Schema.decodeUnknownOption(fields.projects);

class Save extends Command.Service<Save>()("pico/workspaces-ui/Save", {
  args: {
    workspace: WorkspaceId,
    patch: Schema.Struct({
      name: Schema.optionalKey(Schema.String),
      projects: Schema.optionalKey(Schema.Array(Schema.String)),
    }),
  },
  success: Schema.Void,
  error: Schema.String,
}) {}

const save = Save.toLayer(
  Daemon.useSync(
    (daemon) =>
      ({ workspace, patch }) =>
        daemon.call(WorkspacesApi.actions.patch, { id: workspace, ...patch }).pipe(
          Effect.mapError((failed) =>
            failed._tag === "Offline"
              ? "pico is not reachable. Try again once it is running."
              : reasonOf(failed),
          ),
          Effect.flatMap((answer) =>
            answer._tag === "WorkspaceNotFound"
              ? Effect.fail("the workspace no longer exists.")
              : Effect.void,
          ),
        ),
  ),
);

const Attempt = UiSchema.TaggedEnum({
  Idle: {},
  Saving: {},
  NotSaved: { why: Schema.String },
});

// chosen is the folder as the system's dialog gave it, whose spaces at either end are its own.
const Field = Schema.Struct({ folder: Schema.String, chosen: Schema.NullOr(Schema.String) });
type Field = typeof Field.Type;

const Form = Schema.Struct({
  name: Schema.String,
  folders: Schema.Array(Field),
  // Whether Save was pressed, so that the fields say what is wrong with them.
  tried: Schema.Boolean,
  choosing: Schema.Boolean,
  dialogProblem: Schema.NullOr(Schema.String),
  attempt: Attempt,
  ending: Schema.Boolean,
});
type Form = typeof Form.Type;

const Message = UiSchema.TaggedEnum({
  TypedName: { name: Schema.String },
  TypedFolder: { at: Schema.Int, folder: Schema.String },
  PressedChoose: { at: Schema.Int },
  Chose: { at: Schema.Int, folder: Schema.NullOr(Schema.String) },
  FailedChoose: { reason: Schema.String },
  Submitted: {},
  HeldEnter: {},
  Saved: {},
  FailedSave: { why: Schema.String },
  RequestedClose: {},
  Gone: {},
});

const First = Html.ref("First", "input");
const Name = Html.ref("Name", "input");

const textOf = ({ folder, chosen }: Field) => (folder === chosen ? folder : folder.trim());

const isWrong = (field: Field) => {
  const text = textOf(field);
  return text !== "" && Option.isNone(decodeProjects([text]));
};

const projectsOf = (folders: ReadonlyArray<Field>) =>
  decodeProjects(folders.map(textOf).filter((text) => text !== ""));

const isBusy = ({ attempt, ending }: Form) => attempt._tag === "Saving" || ending;

const focus = (ref: typeof First) => HtmlCommand.focus(ref, () => Component.noop);

const viewOver = (dialog: FolderDialog | null) => {
  const Choose = (at: number) =>
    Command.make("pico/workspaces-ui/ChooseFolder", {}, () =>
      (dialog === null ? Effect.succeed(null) : dialog.choose).pipe(
        Effect.match({
          onSuccess: (folder) => Message.Chose({ at, folder }),
          onFailure: (reason) => Message.FailedChoose({ reason }),
        }),
      ),
    );
  return Html.component({
    name: "EditWorkspace",
    props: EditWorkspace.props,
    model: Form,
    message: Message,
    events: EditWorkspaceEvent,
  }).make({
    init: ($) => ({
      name: $.props.workspace.name,
      folders:
        $.props.workspace.projects.length === 0
          ? [{ folder: "", chosen: null }]
          : $.props.workspace.projects.map((folder) => ({ folder, chosen: null })),
      tried: false,
      choosing: false,
      dialogProblem: null,
      attempt: Attempt.Idle(),
      ending: false,
    }),
    update: {
      TypedName: ($, { name }) =>
        isBusy($.model) ? $.model : $.evolve({ name, attempt: Attempt.Idle() }),
      TypedFolder: ($, { at, folder }) =>
        isBusy($.model)
          ? $.model
          : $.evolve({
              folders: $.model.folders.map((each, nth) =>
                nth === at ? { ...each, folder } : each,
              ),
              dialogProblem: null,
              attempt: Attempt.Idle(),
            }),
      PressedChoose: ($, { at }) =>
        isBusy($.model) || $.model.choosing
          ? $.model
          : $.evolve({ choosing: true, dialogProblem: null }).run(Choose(at).make()),
      Chose: ($, { at, folder }) =>
        folder === null || isBusy($.model)
          ? $.evolve({ choosing: false })
          : $.evolve({
              choosing: false,
              folders: $.model.folders.map((each, nth) =>
                nth === at ? { folder, chosen: folder } : each,
              ),
              attempt: Attempt.Idle(),
            }),
      FailedChoose: ($, { reason }) => $.evolve({ choosing: false, dialogProblem: reason }),
      Submitted: ($) => {
        if (isBusy($.model)) return $.model;
        const { workspace, mode } = $.props;
        const name = decodeName($.model.name);
        const projects = projectsOf($.model.folders);
        if (mode === "name" && Option.isNone(name))
          return $.evolve({ tried: true }).run(focus(Name));
        if (mode === "folders" && Option.isNone(projects))
          return $.evolve({ tried: true }).run(focus(First));
        const patch =
          mode === "name"
            ? { name: Option.getOrThrow(name) }
            : { projects: Option.getOrThrow(projects) };
        return $.evolve({ dialogProblem: null, attempt: Attempt.Saving() }).run(
          Save.make({ workspace: workspace.id, patch }).pipe(
            Command.match({
              onSuccess: () => Message.Saved(),
              onFailure: (why) => Message.FailedSave({ why }),
            }),
          ),
        );
      },
      HeldEnter: ($) => $.model,
      Saved: ($) => $.evolve({ ending: true }),
      FailedSave: ($, { why }) => $.evolve({ attempt: Attempt.NotSaved({ why }) }),
      RequestedClose: ($) => (isBusy($.model) ? $.model : $.evolve({ ending: true })),
      Gone: ($) => ($.model.ending ? $.emit(EditWorkspaceEvent.Closed()) : $.model),
    },
    view: (h, model) => {
      const { attempt, choosing, dialogProblem, tried } = model;
      const { mode, workspace } = h.props;
      const busy = isBusy(model);
      const problem = (id: string, text: string | false) =>
        text !== false &&
        h.p.key(id).attrs({ id, role: "alert" }).class(styles.problem).children(text);
      const button = (off: boolean) =>
        h.button
          .class(styles.button)
          .attrs({ type: "button", "aria-disabled": off ? "true" : undefined });
      const input = (id: string, wrong: boolean, problemId: string) =>
        h.input.attrs({
          id,
          type: "text",
          autocomplete: "off",
          readonly: busy ? "" : undefined,
          "aria-invalid": wrong ? "true" : undefined,
          "aria-describedby": wrong ? problemId : undefined,
        });
      const several = model.folders.length > 1;
      const firstWrong = model.folders.findIndex(isWrong);
      const wrongName = tried && Option.isNone(decodeName(model.name));
      const nameField = [
        h.label.attr("for", h.id("name")).children("Name"),
        input(h.id("name"), wrongName, h.id("name-problem"))
          .ref(Name)
          .value(model.name)
          .on("input", ({ value }) => Message.TypedName({ name: value })),
        problem(h.id("name-problem"), wrongName && "Enter a name."),
      ];
      const folderFields = model.folders.flatMap((field, at) => {
        const wrong = tried && isWrong(field);
        const [id, problemId] = [h.id(`folder-${at}`), h.id(`folder-problem-${at}`)];
        const typed = input(id, wrong, problemId)
          .attrs({
            placeholder: "/Users/me/app",
            autocapitalize: "none",
            autocorrect: "off",
            spellcheck: "false",
          })
          .value(field.folder)
          .on("input", ({ value }) => Message.TypedFolder({ at, folder: value }));
        return [
          h.label
            .key(`label-${at}`)
            .attr("for", id)
            .children(several ? `Folder ${at + 1}` : "Folder (optional)"),
          h.div
            .key(`row-${at}`)
            .class(styles.row)
            .children(
              at === firstWrong ? typed.ref(First) : typed,
              dialog !== null &&
                button(busy || choosing)
                  .on("click", Message.PressedChoose({ at }))
                  .children("Choose folder…"),
            ),
          problem(problemId, wrong && "Enter the full path, such as /Users/me/app."),
        ];
      });
      return Dialog.Dialog(h, {
        props: { open: !model.ending, disablePointerDismissal: true },
        onEmit: {
          RequestedOpen: () => undefined,
          RequestedClose: () => Message.RequestedClose(),
          Settled: ({ open }) => (open ? undefined : Message.Gone()),
        },
        view: (parts) =>
          h.div(
            parts.portal(h.div)?.children(
              parts.backdrop(h.div.class(styles.backdrop)),
              parts.viewport(h.div.class(styles.viewport)).children(
                parts.popup(h.div.class(styles.popup)).children(
                  parts
                    .title(h.h2.class(styles.title))
                    .children(mode === "name" ? "Rename workspace" : "Change folder"),
                  h.form
                    .class(styles.form)
                    .attr("novalidate", "")
                    .on("submit", Message.Submitted())
                    .on(
                      "keydown",
                      ({ key, repeat }) =>
                        key === "Enter" && repeat ? Message.HeldEnter() : undefined,
                      { preventDefault: true },
                    )
                    .children(
                      ...(mode === "name" ? nameField : folderFields),
                      mode === "folders" &&
                        several &&
                        h.p.class(styles.hint).children("Empty a field to remove that folder."),
                      problem(
                        h.id("dialog-problem"),
                        mode === "folders" &&
                          dialogProblem !== null &&
                          `The folder dialog could not open: ${dialogProblem}. Type the path instead.`,
                      ),
                      problem(
                        h.id("problem"),
                        attempt._tag === "NotSaved" &&
                          `${workspace.name} could not be changed: ${attempt.why}`,
                      ),
                      h.div.class(styles.actions).children(
                        parts.close(button(busy)).children("Cancel"),
                        button(busy)
                          .class(styles.create)
                          .attr("type", "submit")
                          .children(attempt._tag === "Saving" ? "Saving…" : "Save"),
                      ),
                    ),
                ),
              ),
            ),
          ),
      });
    },
  });
};

export const editWorkspace = Layer.unwrap(
  Effect.map(FolderDialog, (dialog) =>
    EditWorkspace.toLayer(viewOver(dialog)).pipe(Layer.provide(save)),
  ),
);
