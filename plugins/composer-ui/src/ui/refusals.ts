import * as Atom from "effect/reactivity/Atom";
import type { Seq, SessionId } from "@usepico/transcript/api";

// What each field of a session refused: the field at the bottom, and the edit at each place.
export type Field = "bottom" | `edit ${number | "first"}`;

export const fieldOf = (edit: { readonly place: Seq | null } | undefined): Field =>
  edit === undefined ? "bottom" : `edit ${edit.place ?? "first"}`;

export type Refusals = ReadonlyMap<Field, ReadonlyArray<string>>;

export const refusals = Atom.make<ReadonlyMap<SessionId, Refusals>>(new Map()).pipe(Atom.keepAlive);

export const noRefusals: Refusals = new Map();
