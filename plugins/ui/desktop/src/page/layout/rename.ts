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
}: {
  readonly spaces: () => ReadonlyArray<Space>;
  readonly strip: HTMLElement;
  readonly redraw: () => void;
  readonly settle: (space: Space) => void;
  readonly changed: () => void;
}) => {
  let renaming: Renaming | undefined;

  const end = (field: HTMLInputElement, name: string | null, back: boolean) => {
    if (renaming?.field !== field) return;
    const id = renaming.space;
    renaming = undefined;
    const space = spaces().find((each) => each.id === id);
    const named = name?.trim() ?? "";
    const renamed = space !== undefined && named !== "" && named !== space.title;
    if (renamed) space.title = named;
    if (back) {
      redraw();
      strip.querySelector<HTMLElement>(`[data-key="title ${id}"]`)?.focus();
    } else if (space !== undefined) settle(space);
    if (renamed) changed();
  };

  return {
    field: () => renaming,
    // Ends the rename in progress with the name typed so far, as leaving its field does, or only one of
    // the Space given.
    finish: (space?: string) => {
      if (renaming !== undefined && (space === undefined || renaming.space === space))
        end(renaming.field, renaming.field.value, false);
    },
    start: (id: string) => {
      const space = spaces().find((each) => each.id === id);
      if (space === undefined) return;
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
