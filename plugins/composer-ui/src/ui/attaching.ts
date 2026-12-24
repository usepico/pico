import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as Mount from "effect/ui/Mount";

const imageTypes = ["image/png", "image/jpeg", "image/gif", "image/webp"];

export const accept = imageTypes.join(",");

export const isImage = (file: File) => imageTypes.includes(file.type);

export const notAnImage = ({ name }: File) =>
  `${name} is not a supported image type. Attach PNG, JPEG, GIF or WebP images.`;

export const notAttached = (name: string, why: string) => `${name} could not be attached: ${why}`;

// The browser's own, which the types this package is checked with leave out.
interface Pasted {
  readonly clipboardData: {
    readonly files: Iterable<File>;
    readonly getData: (type: "text/plain") => string;
  } | null;
  readonly preventDefault: () => void;
}
interface Pastable {
  readonly addEventListener: (type: "paste", listener: (event: Pasted) => void) => void;
  readonly removeEventListener: (type: "paste", listener: (event: Pasted) => void) => void;
}

// Some systems put the names of copied files on the clipboard as text beside them.
const isNames = (text: string, files: ReadonlyArray<File>) => {
  const names = new Set(files.map(({ name }) => name.normalize()));
  return text.split(/\r\n|\r|\n/u).every((line) => names.has(line.normalize()));
};

// The files of each paste into the element. The browser still inserts the text that came with them,
// at the caret and as one step to undo, so this cancels its paste only when there is none to keep:
// for files copied in Finder it would insert their names, though the event then holds no text. An
// element's own paste handler cannot attach files without cancelling the text.
export const PastedFiles = Mount.makeStream("pico/composer-ui/PastedFiles", {}, (node: Pastable) =>
  Stream.callback<ReadonlyArray<File>>((pastes) =>
    Effect.acquireRelease(
      Effect.sync(() => {
        const listener = (event: Pasted) => {
          const files = [...(event.clipboardData?.files ?? [])];
          if (files.length === 0) return;
          const text = event.clipboardData?.getData("text/plain") ?? "";
          if (text === "" || isNames(text, files)) event.preventDefault();
          Queue.offerUnsafe(pastes, files);
        };
        node.addEventListener("paste", listener);
        return listener;
      }),
      (listener) => Effect.sync(() => node.removeEventListener("paste", listener)),
    ),
  ),
);
