import * as Schema from "effect/Schema";
import * as Feature from "effect/ui/Feature";
import { ActionName } from "@usepico/kernel-api";
import { MentionSource } from "@usepico/mentions-ui/api";
import { UiHook, UiPlugin } from "@usepico/ui/client";
import { FileDescription, FileViewProps, Line } from "./schemas.ts";

export { FilesUiApi } from "./actions.ts";
export { Content, ContentEvent } from "./viewer-kit.ts";
export { Scrolled } from "./ui/scroll/scrolled.ts";
export { OwnPlace } from "./ui/scroll/kept-place.ts";
export {
  ContentHash,
  Entry,
  FileAt,
  FileDescription,
  FileState,
  FileViewProps,
  Line,
  Listing,
  listLimit,
  type ReadAnswer,
  readLimit,
  textLimit,
} from "./schemas.ts";

export const Viewer = Schema.Struct({
  type: ActionName,
  order: Schema.Int,
  lines: Schema.optionalKey(Schema.Boolean),
});
export type Viewer = typeof Viewer.Type;

export const FileViewers = Schema.Struct({ file: FileDescription, viewers: Schema.Array(Viewer) });
export type FileViewers = typeof FileViewers.Type;

const unlawful = ({ plugin, input, output }: UiHook.Ran<FileViewers>): string | undefined => {
  if (JSON.stringify(output.file) !== JSON.stringify(input.file)) return "changed the file";
  const held = new Set(input.viewers.map(({ type }) => type));
  for (const { type } of output.viewers) {
    if (held.has(type)) continue;
    if (!type.startsWith(`${plugin}/`))
      return `added the viewer ${type}, which is outside ${plugin}/`;
    held.add(type);
  }
  return output.viewers.length - new Set(output.viewers.map(({ type }) => type)).size > 0
    ? "lists a viewer twice"
    : undefined;
};

export const defaultOrder = 0;
export const builtInOrder = 100;

declare const FileViewType: unique symbol;
export interface FileViewOf<T extends string> {
  readonly [FileViewType]: T;
  readonly key: `feature/${T}/file-view`;
}

const fileViewOf = <T extends string>(type: T) =>
  Feature.Service<FileViewOf<T>>()(`${type}/file-view`, { props: FileViewProps });

const fileViews = new Map<string, unknown>();

export const FileView = <const T extends string>(type: T): ReturnType<typeof fileViewOf<T>> => {
  const known = fileViews.get(type);
  if (known !== undefined) return known as ReturnType<typeof fileViewOf<T>>;
  const view = fileViewOf(type);
  fileViews.set(type, view);
  return view;
};

export const viewerTypes = {
  directory: "pico/files-ui/directory",
  text: "pico/files-ui/text",
  image: "pico/files-ui/image",
} as const;

export class FilePage extends Feature.Service<FilePage>()("pico/files-ui/file-page", {
  props: Schema.Struct({ path: Schema.String, line: Schema.optionalKey(Line) }),
}) {}

export class FilePicture extends Feature.Service<FilePicture>()("pico/files-ui/picture", {
  props: Schema.Struct({ path: Schema.String, alt: Schema.String, inLink: Schema.Boolean }),
}) {}

export const filesSourceType = "pico/files-ui/files";

const base = UiPlugin.api("pico/files-ui", {
  features: [
    FilePage,
    FilePicture,
    MentionSource(filesSourceType),
    FileView(viewerTypes.directory),
    FileView(viewerTypes.text),
    FileView(viewerTypes.image),
  ],
  hooks: {
    viewers: UiHook.define({
      description:
        "The views a FilePage can show a file or a folder with. The value is the file as watch describes it and viewers, a list of { type, order, lines? }; lines: true says the view marks the line that FileView receives as line, and absent means false. The page shows the first viewer in order of order, smaller first, and then of type name; when it is opened with a line, the viewers with lines: true come before all the others. The value starts with no viewer, and pico/files-ui itself adds its three at order 100: pico/files-ui/directory for a folder, pico/files-ui/text, with lines: true, for text and pico/files-ui/image for an image and for a file whose name ends in .svg, whatever its content, and none for another binary file. A handler adds a viewer, as FilesUi.offer does, and only of a type under its own plugin name, such as acme/csv-ui/columns for acme/csv-ui, whose FileView it provides; it may change the order of a viewer or drop one, and leaves the file as it is. A handler that adds another plugin's type, changes the file, lists a type twice, throws or returns a value the schema rejects is skipped with a warning. A viewer whose FileView no plugin provides shows a notice in the page, with the switcher still offering it. The person can pick another viewer by its plugin name.",
      value: FileViewers,
      onFailure: "skip",
      check: unlawful,
    }),
  },
});

const offer = (
  type: string,
  when: (file: FileDescription) => boolean,
  options?: { readonly order?: number; readonly lines?: boolean },
) => {
  const named = ActionName.make(type);
  return base.hooks.viewers.on("extend", (value) =>
    when(value.file) && !value.viewers.some((viewer) => viewer.type === named)
      ? {
          ...value,
          viewers: [
            ...value.viewers,
            {
              type: named,
              order: options?.order ?? defaultOrder,
              lines: options?.lines ?? false,
            },
          ],
        }
      : value,
  );
};

export const FilesUi = { ...base, offer };

export { pathOfHref } from "./ui/href.ts";
export { mebibytes } from "./ui/size.ts";
export { FileViewer, type BytesShown, type DirectoryShown, type TextShown } from "./viewer.ts";
