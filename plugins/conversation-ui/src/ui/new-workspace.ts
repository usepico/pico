import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Command from "effect/ui/Command";
import * as Component from "effect/ui/Component";
import * as UiSchema from "effect/ui/UiSchema";
import * as Html from "effect/ui/html/Html";
import * as HtmlCommand from "effect/ui/html/HtmlCommand";
import * as Dialog from "effect/ui/kit/Dialog";
import { FolderDialog } from "@usepico/ui/client";
import { WorkspaceId, WorkspacesApi, isWindowsPath } from "@usepico/workspaces/api";
import { NewWorkspace, NewWorkspaceEvent } from "../api.ts";
import styles from "./new-workspace.module.css";
import { CreateWorkspace, Workspaces } from "./workspaces.ts";

const Attempt = UiSchema.TaggedEnum({
  Idle: {},
  Creating: {},
  NotCreated: { why: Schema.String },
});

const Form = Schema.Struct({
  folder: Schema.String,
  // The folder as the system's dialog gave it, whose spaces at either end are its own.
  chosen: Schema.NullOr(Schema.String),
  // null until the user edits it, and again once the folder changes while it is empty. The folder's name stands in for null.
  name: Schema.NullOr(Schema.String),
  // Whether Create was pressed, so that the fields say what is wrong with them.
  tried: Schema.Boolean,
  choosing: Schema.Boolean,
  dialogProblem: Schema.NullOr(Schema.String),
  attempt: Attempt,
  // What the form ends with, once it is on its way out.
  end: Schema.NullOr(NewWorkspaceEvent),
});
type Form = typeof Form.Type;

const Message = UiSchema.TaggedEnum({
  TypedFolder: { folder: Schema.String },
  TypedName: { name: Schema.String },
  PressedChoose: {},
  Chose: { folder: Schema.NullOr(Schema.String) },
  FailedChoose: { reason: Schema.String },
  Submitted: {},
  HeldEnter: {},
  Created: { workspace: WorkspaceId },
  FailedCreate: { why: Schema.String },
  RequestedClose: {},
  Gone: {},
});

const Folder = Html.ref("Folder", "input");
const Name = Html.ref("Name", "input");

const { fields } = WorkspacesApi.actions.create.input;
const decodeName = Schema.decodeUnknownOption(fields.name);
const decodeProjects = Schema.decodeUnknownOption(fields.projects);

const folderOf = ({ folder, chosen }: Form) => (folder === chosen ? folder : folder.trim());

const lastSegment = (path: string) =>
  path
    .split(isWindowsPath(path) ? /[\\/]/u : "/")
    .filter(Boolean)
    .at(-1);

const nameOf = (form: Form) => form.name ?? lastSegment(folderOf(form)) ?? "";

const refilled = ({ name }: Form) => (name === "" ? null : name);

const inputOf = (form: Form) => {
  const folder = folderOf(form);
  return {
    name: Option.getOrNull(decodeName(nameOf(form))),
    projects: Option.getOrNull(decodeProjects(folder === "" ? [] : [folder])),
  };
};

const isBusy = ({ attempt, end }: Form) => attempt._tag === "Creating" || end !== null;

const focus = (ref: typeof Folder) => HtmlCommand.focus(ref, () => Component.noop);

const viewOver = (dialog: FolderDialog | null) => {
  const Choose = Command.make("pico/conversation-ui/ChooseFolder", {}, () =>
    (dialog === null ? Effect.succeed(null) : dialog.choose).pipe(
      Effect.match({
        onSuccess: (folder) => Message.Chose({ folder }),
        onFailure: (reason) => Message.FailedChoose({ reason }),
      }),
    ),
  );
  return Html.component({
    name: "NewWorkspace",
    props: NewWorkspace.props,
    model: Form,
    message: Message,
    events: NewWorkspaceEvent,
    // Not shown: a list that is open takes in the workspace made here, for the page that opens in it.
    queries: { workspaces: { query: Workspaces, args: () => ({}) } },
  }).make({
    init: () => ({
      folder: "",
      chosen: null,
      name: null,
      tried: false,
      choosing: false,
      dialogProblem: null,
      attempt: Attempt.Idle(),
      end: null,
    }),
    update: {
      TypedFolder: ($, { folder }) =>
        isBusy($.model)
          ? $.model
          : $.evolve({
              folder,
              name: refilled($.model),
              dialogProblem: null,
              attempt: Attempt.Idle(),
            }),
      TypedName: ($, { name }) =>
        isBusy($.model) ? $.model : $.evolve({ name, attempt: Attempt.Idle() }),
      PressedChoose: ($) =>
        isBusy($.model) || $.model.choosing
          ? $.model
          : $.evolve({ choosing: true, dialogProblem: null }).run(Choose.make()),
      Chose: ($, { folder }) =>
        folder === null || isBusy($.model)
          ? $.evolve({ choosing: false })
          : $.evolve({
              choosing: false,
              folder,
              chosen: folder,
              name: refilled($.model),
              attempt: Attempt.Idle(),
            }),
      FailedChoose: ($, { reason }) => $.evolve({ choosing: false, dialogProblem: reason }),
      Submitted: ($) => {
        if (isBusy($.model)) return $.model;
        const { name, projects } = inputOf($.model);
        if (name === null) return $.evolve({ tried: true }).run(focus(Name));
        if (projects === null) return $.evolve({ tried: true }).run(focus(Folder));
        return $.evolve({ dialogProblem: null, attempt: Attempt.Creating() }).run(
          CreateWorkspace.make({ name, projects }).pipe(
            Command.match({
              onSuccess: (workspace) => Message.Created({ workspace }),
              onFailure: (why) => Message.FailedCreate({ why }),
            }),
          ),
        );
      },
      HeldEnter: ($) => $.model,
      Created: ($, { workspace }) => $.evolve({ end: NewWorkspaceEvent.Created({ workspace }) }),
      FailedCreate: ($, { why }) => $.evolve({ attempt: Attempt.NotCreated({ why }) }),
      RequestedClose: ($) =>
        isBusy($.model) ? $.model : $.evolve({ end: NewWorkspaceEvent.Closed() }),
      Gone: ($) => ($.model.end === null ? $.model : $.emit($.model.end)),
    },
    view: (h, model) => {
      const { attempt, choosing, dialogProblem, tried } = model;
      const input = inputOf(model);
      const busy = isBusy(model);
      const [folderProblem, nameProblem] = [h.id("folder-problem"), h.id("name-problem")];
      const problem = (id: string, text: string | false) =>
        text !== false &&
        h.p.key(id).attrs({ id, role: "alert" }).class(styles.problem).children(text);
      // Not disabled, as that would take the focus from the pressed button or the field.
      const field = (label: string, wrong: boolean, problemId: string) =>
        h.input.attrs({
          id: h.id(label),
          type: "text",
          autocomplete: "off",
          readonly: busy ? "" : undefined,
          "aria-invalid": wrong ? "true" : undefined,
          "aria-describedby": wrong ? problemId : undefined,
        });
      const button = (off: boolean) =>
        h.button
          .class(styles.button)
          .attrs({ type: "button", "aria-disabled": off ? "true" : undefined });
      const wrongFolder = tried && input.projects === null;
      const wrongName = tried && input.name === null;
      return Dialog.Dialog(h, {
        props: { open: model.end === null, disablePointerDismissal: true },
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
                  parts.title(h.h2.class(styles.title)).children("New workspace"),
                  h.form
                    .class(styles.form)
                    .attr("novalidate", "")
                    .on("submit", Message.Submitted())
                    // The browser repeats the press of a key that stays down.
                    .on(
                      "keydown",
                      ({ key, repeat }) =>
                        key === "Enter" && repeat ? Message.HeldEnter() : undefined,
                      { preventDefault: true },
                    )
                    .children(
                      h.label.attr("for", h.id("name")).children("Name"),
                      field("name", wrongName, nameProblem)
                        .ref(Name)
                        .value(nameOf(model))
                        .on("input", ({ value }) => Message.TypedName({ name: value })),
                      problem(nameProblem, wrongName && "Enter a name."),
                      h.label.attr("for", h.id("folder")).children("Folder (optional)"),
                      h.div.class(styles.row).children(
                        field("folder", wrongFolder, folderProblem)
                          .ref(Folder)
                          .attrs({
                            placeholder: "Full path",
                            autocapitalize: "none",
                            autocorrect: "off",
                            spellcheck: "false",
                          })
                          .value(model.folder)
                          .on("input", ({ value }) => Message.TypedFolder({ folder: value })),
                        dialog !== null &&
                          button(busy || choosing)
                            .on("click", Message.PressedChoose())
                            .children("Choose folder…"),
                      ),
                      problem(
                        folderProblem,
                        wrongFolder &&
                          "Enter the full path, such as /Users/me/app or C:\\Users\\me\\app.",
                      ),
                      problem(
                        h.id("dialog-problem"),
                        dialogProblem !== null &&
                          `The folder dialog could not open: ${dialogProblem}. Type the path instead.`,
                      ),
                      problem(h.id("problem"), attempt._tag === "NotCreated" && attempt.why),
                      h.div.class(styles.actions).children(
                        parts.close(button(busy)).children("Cancel"),
                        button(busy)
                          .class(styles.create)
                          .attr("type", "submit")
                          .children(attempt._tag === "Creating" ? "Creating…" : "Create"),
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

export const newWorkspace = Layer.unwrap(
  Effect.map(FolderDialog, (dialog) => NewWorkspace.toLayer(viewOver(dialog))),
);
