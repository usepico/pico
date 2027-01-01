import * as Schema from "effect/Schema";
import { PanelView } from "@usepico/composer-ui/api";
import { FooterView } from "@usepico/conversation-ui/api";
import { Action, Plugin } from "@usepico/kernel-api";
import { Seq, SessionId } from "@usepico/transcript/api";
import { UiPlugin } from "@usepico/ui/client";

const TakenBack = Schema.TaggedStruct("TakenBack", {});
const NotAnInput = Schema.TaggedStruct("NotAnInput", {});
const NoSession = Schema.TaggedStruct("NoSession", {});

export const RewindUiApi = Plugin.api("pico/rewind-ui", {
  actions: {
    "take-back": Action.define({
      description:
        "Take a session back to before one of its inputs, ending the open run first when there is one and the input exists, so that the next pico/loop/send goes on from the input before it. Repeating the call, or calling it for the same input from two places at once, is safe: a call for an input that is already taken back writes nothing and ends no run, so it never ends the run of the message sent after the first call. Answers TakenBack once pico/rewind/to has written a rewind entry or an earlier one already left the input out, NotAnInput when the session has no input at that seq, and NoSession when the session does not exist; both change nothing and end no run. Waits while another take-back of the same session runs.",
      input: Schema.Struct({
        session: SessionId,
        input: Seq.annotate({ description: "The input's seq, as pico/loop/send answered it" }),
      }),
      output: Schema.Union([TakenBack, NotAnInput, NoSession]),
    }),
  },
});

export const editType = "pico/rewind-ui/edit";
export const editingType = "pico/rewind-ui/editing";

export const EditItem = FooterView(editType);
export const EditingPanel = PanelView(editingType);

export const RewindUi = UiPlugin.api("pico/rewind-ui", { features: [EditItem, EditingPanel] });
