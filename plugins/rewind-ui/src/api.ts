import * as Schema from "effect/Schema";
import { PanelView } from "@usepico/composer-ui/api";
import { FooterView } from "@usepico/conversation-ui/api";
import { Action, Plugin } from "@usepico/kernel-api";
import { InputId } from "@usepico/loop/api";
import { Seq, SessionId } from "@usepico/transcript/api";
import { UiPlugin } from "@usepico/ui/client";

const TakenBack = Schema.TaggedStruct("TakenBack", {});
const NotAPlace = Schema.TaggedStruct("NotAPlace", {});
const NoSession = Schema.TaggedStruct("NoSession", {});

export const RewindUiApi = Plugin.api("pico/rewind-ui", {
  actions: {
    "take-back": Action.define({
      description:
        "Make the conversation of a session go on after an entry, ending the open run first when there is one, so that the next pico/loop/send goes on from there. Calls pico/rewind/to, so after and the places it accepts are the same. Repeating the call with the same id, or calling it with it from two places at once, is safe: a call whose rewind already exists writes nothing and ends no run, so it never ends the run of the message sent after the first call. Answers TakenBack once pico/rewind/to has written a rewind entry or one with this id exists; NotAPlace when after is no place, and NoSession when the session does not exist; both change nothing and end no run. Waits while another take-back of the same session runs.",
      input: Schema.Struct({
        session: SessionId,
        id: InputId.annotate({
          description: "Names this take-back. Pass the id of the message you send next.",
        }),
        after: Seq.annotate({
          description:
            "The seq of the entry the conversation goes on after, as pico/rewind/to takes it",
        }),
      }),
      output: Schema.Union([TakenBack, NotAPlace, NoSession]),
    }),
  },
});

export const editType = "pico/rewind-ui/edit";
export const editingType = "pico/rewind-ui/editing";

export const EditItem = FooterView(editType);
export const EditingPanel = PanelView(editingType);

export const RewindUi = UiPlugin.api("pico/rewind-ui", { features: [EditItem, EditingPanel] });
