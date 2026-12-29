import type * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";
import type * as Query from "effect/ui/Query";
import type { ShownTab } from "../tabs/tabs.ts";
import type { Contract, Services } from "../ui-plugin.ts";

export interface Size {
  readonly share?: number;
  readonly min?: number;
  readonly max?: number;
}

// The Panels of a Space and how they split it, with names the preset's tabs refer to. A row puts its
// children side by side, a column one above the other, and both nest.
//
// share is the part, from 0 to 1, of the width of the row or the height of the column that holds it, without
// the gaps between its children; those with none split what is left evenly. min and max are in pixels,
// along the same axis, and stay on the Panel while the Space lives, so a window that grows leaves a Panel
// at its max. A row or column left with one Panel drops its limits.
export type PanelTree<Name extends string = string> =
  | ({ readonly panel: Name } & Size)
  | (Pick<Size, "share"> & { readonly row: ReadonlyArray<PanelTree<Name>> })
  | (Pick<Size, "share"> & { readonly column: ReadonlyArray<PanelTree<Name>> });

// A whole layout for a Space: what its sidebar shows, how its Panels split it, and the tabs in them.
// The window draws sidebar and panels as a small picture and an outline before anyone chooses the
// preset, and runs nothing for it. tabs runs once, on the choice, and answers each Panel's tabs by its
// name, the first tab of each shown. A Panel it leaves out stays empty. If tabs fails or dies, the window
// leaves the Space blank and tells the person. It runs in a scope that closes once the window has laid the
// tabs out, with a success exit, or has not, with a failure or an interrupt: register what it creates for
// the tabs, such as a draft, with Effect.addFinalizer, to undo it when the exit is not a success.
export interface Preset<Name extends string = string> {
  readonly id: string;
  readonly label: string;
  readonly note?: string;
  readonly sidebar?: Contract;
  readonly panels: PanelTree<Name>;
  readonly tabs?: Effect.Effect<
    { readonly [K in Name]?: ReadonlyArray<ShownTab> },
    never,
    Services | Query.Cache | Scope.Scope
  >;
}

// Types a preset by the Panel names its tree holds, so that tabs can name no other.
export const preset = <const Name extends string, const Id extends string>(
  made: Preset<Name> & { readonly id: Id },
): Preset & { readonly id: Id } => made;
