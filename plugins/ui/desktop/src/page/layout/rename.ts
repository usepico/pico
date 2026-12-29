import { makeRenameField, type Renaming } from "./strip.ts";
import type { Space } from "./space.ts";

// The rename of a Space in progress, if any. redraw builds the strip again around the field,
// settle ends the rename in the strip without building it again, and changed runs after a Space got its new name.
export const makeRenaming = ({
  spaces,
  strip,
  redraw,
  settle,
  changed,
  started,
}: {
  readonly spaces: () => ReadonlyArray<Space>;
  readonly strip: HTMLElement;
  readonly redraw: () => void;
  readonly settle: (space: Space) => void;
  readonly changed: () => void;
  // Runs when a rename begins.
  readonly started: () => void;
}) => {
  let renaming: Renaming | undefined;

  // Gives the Space the name unless it is empty or the one it has, and answers whether it did.
  const named = (space: Space | undefined, name: string | null) => {
    const wanted = name?.trim() ?? "";
    const renamed = space !== undefined && wanted !== "" && wanted !== space.title;
    if (renamed) space.title = wanted;
    return renamed;
  };

  const end = (field: HTMLInputElement, name: string | null, back: boolean) => {
    if (renaming?.field !== field) return;
    const id = renaming.space;
    renaming = undefined;
    const space = spaces().find((each) => each.id === id);
    const renamed = named(space, name);
    if (back) {
      redraw();
      strip.querySelector<HTMLElement>(`[data-key="title ${id}"]`)?.focus();
    } else if (space !== undefined) settle(space);
    if (renamed) changed();
  };

  return {
    // Renames a Space from a field of its own, which the strip shows at once.
    set: (space: Space, name: string) => {
      if (!named(space, name)) return;
      redraw();
      changed();
    },
    field: () => renaming,
    // Ends the rename of the Space given with the name typed so far, as leaving its field does.
    finish: (space: string) => {
      if (renaming?.space === space) end(renaming.field, renaming.field.value, false);
    },
    start: (id: string) => {
      const space = spaces().find((each) => each.id === id);
      if (space === undefined) return;
      started();
      if (renaming?.space === id) {
        renaming.field.focus();
        return;
      }
      if (renaming !== undefined) end(renaming.field, renaming.field.value, false);
      const field = makeRenameField(space.title, (name, back) => end(field, name, back));
      renaming = { space: id, field };
      redraw();
      field.focus();
      field.select();
    },
  };
};
