import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Command from "effect/ui/Command";
import * as UiSchema from "effect/ui/UiSchema";
import type { OpenFile } from "@usepico/ui/client";
import { Line } from "../../schemas.ts";
import { Offline } from "../queries.ts";
import { Seen } from "../page-queries.ts";

export const Message = UiSchema.TaggedEnum({
  Shown: { shown: Schema.Boolean },
  Roomed: { room: Schema.Int },
  Menu: { open: Schema.Boolean },
  Left: {},
  Picked: { page: Schema.String, type: Schema.String, focus: Schema.Boolean },
  Opened: { path: Schema.String, where: Schema.Literals(["replace", "beside"]) },
  Saw: { seen: Schema.Union([Seen, Offline]) },
  Moved: {},
  Arrived: { line: Line },
  PressedOpen: { target: Schema.String },
  OpenedByApp: { press: Schema.Int, how: Schema.Literals(["opened", "shown-in-folder"]) },
  FailedToOpen: { press: Schema.Int, reason: Schema.String },
});

export const OpenLabel = "Open in default app";

// The line under the bar about the last press of the button.
export const openLine = (name: string, reason: string | null) =>
  reason === null
    ? `${name} could run as a program, so it was shown in its folder instead.`
    : `Could not open ${name}: ${reason}.`;

export const openCommand = (openFile: OpenFile) =>
  Command.make(
    "pico/files-ui/OpenFile",
    { args: { target: Schema.String, press: Schema.Int } },
    ({ target, press }) =>
      openFile.open(target).pipe(
        Effect.match({
          onSuccess: (how) => Message.OpenedByApp({ press, how }),
          onFailure: (reason) => Message.FailedToOpen({ press, reason }),
        }),
      ),
  );
