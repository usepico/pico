import * as Layer from "effect/Layer";
import * as Struct from "effect/Struct";
import { Drafts } from "@usepico/ui/client";
import { DraftStore } from "./draft-store.ts";

// What plugins get of the store: they cannot forget the draft of a session, nor wait for a write, and
// Entries waits for one that starts.
export const DraftsLive = Layer.effect(
  Drafts,
  DraftStore.useSync((store) =>
    Drafts.of(Struct.omit(store, ["forget", "head", "started", "written"])),
  ),
);
