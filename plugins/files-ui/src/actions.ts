import * as Schema from "effect/Schema";
import { Action, Plugin } from "@usepico/kernel-api";
import {
  CountAnswer,
  FileState,
  HeldBytes,
  Listing,
  listLimit,
  ReadAnswer,
  readLimit,
} from "./schemas.ts";

export const FilesUiApi = Plugin.api("pico/files-ui", {
  actions: {
    watch: Action.define({
      description:
        "Stream what a path is, for a person looking at it: Found with its description, Missing, or Unreadable with a reason. The first item comes at once; a later item comes when the path changes, is replaced, is deleted or appears, and none equals the one before. A change shows within about a second when the system reports it, and within about 3 seconds when it does not. A file's description has its byte size, its mtime in milliseconds, a version and its content, told from its first 8 KiB: image (PNG, JPEG, GIF, WebP, AVIF, BMP or ICO), binary for any other file that starts with %PDF- or holds a NUL byte there, or else text, so an SVG is text unless it is UTF-16; a picture also has dimensions, { width, height } as a viewer lays it out, which is a raster picture's size after its EXIF turn, or an SVG's width and height in CSS pixels, the missing one taken from its viewBox, or else its viewBox, and is absent when the first 8 KiB (256 KiB for a JPEG) do not tell it, as for a PNG that is cut, an ICO or an SVG whose root tag comes later; a folder's has only its path. The version is an opaque string that differs whenever the bytes may have changed, also when size and mtime stay the same, and a file that stops being readable is Unreadable; compare versions, never read them. The path is absolute or starts with ~/, which means the daemon's home; a relative path is Unreadable. Symbolic links are followed and the path stays as given, so a link to a folder is a folder and a dangling link is Missing. Pipes, sockets and devices are Unreadable. The stream stays open after Missing, and releases what it watches when it ends. It follows the file with system events on its folder and the folder above, and on each link of a chain of up to 8 and the target it ends at, and it describes the path again at most 2 seconds after it last did, with or without an event, so a change the system never reports still shows, including in a folder more than two levels above the path. Use list for the entries of a folder and read for bytes.",
      stream: true,
      input: Schema.Struct({ path: Schema.String }),
      output: FileState,
    }),
    list: Action.define({
      description: `Stream the entries of a folder, in no order, at most ${listLimit} of them with truncated true when there were more. The first item comes at once; a later item, the whole list again, comes when an entry is added, removed, or changes size or mtime, also for an edit that leaves the folder's own mtime alone. A change shows within about a second when the system reports it, and within about 6 seconds when it does not. A symbolic link shows the kind of its target, and a dangling one shows as a file. A folder that is deleted later gives an empty list, and the stream goes on and lists the folder again once it is back. Fails when the path is relative, missing or not a readable folder. Follows the folder with system events, and reads it in full again at most 5 seconds after it last did, with or without an event, however many events come in between. Releases what it watches when it ends.`,
      stream: true,
      input: Schema.Struct({ path: Schema.String }),
      output: Listing,
    }),
    read: Action.define({
      description: `Read length bytes of a file from offset, or fewer at its end, following symbolic links, as raw bytes. length is at most ${readLimit} (20 MiB). The bytes read are the part, and the answer always has hash, the lowercase hex SHA-256 of the whole part as the file is now. known says the caller holds the first known.length bytes of the part, whose SHA-256 is known.hash; known.length may be 0 and may exceed the part. When those bytes are still the start of the part, the answer leaves them out: it has no data if they are all of the part, else data holds the bytes after them, with from equal to offset plus known.length. In any other case, including no known, a shorter file, or first bytes that were replaced, cut or rewritten with the same length, data holds all of the part and from equals offset. A caller that joins its bytes with data must compare the SHA-256 of the result with hash before it uses them, and ask again without known when they differ. Fails for a relative path and for a path that is missing, unreadable, a folder, a pipe, a socket or a device.`,
      input: Schema.Struct({
        path: Schema.String,
        offset: Schema.optionalKey(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))),
        length: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: readLimit })),
        known: Schema.optionalKey(HeldBytes),
      }),
      output: ReadAnswer,
    }),
    count: Action.define({
      description:
        "Count the line breaks (byte 10) before the place before in a file, following symbolic links, for a caller that holds the bytes from before on and wants to number their lines without reading what precedes them. part is the length and lowercase hex SHA-256 of the bytes the caller holds from before; the answer is { changed: true } when the file has other bytes there now, shorter or longer, and the caller reads again. Otherwise it is { from, breaks }: breaks is the number of line breaks in the file from byte from up to before. from is 0, or since.offset when since names bytes that are still where it says, in which case the caller adds its own count of the line breaks before since.offset. since is optional and is used only when since.offset is at most before; bytes there that differ are ignored and from is 0. The file is read through one handle, counted first and then checked against part and since, so a file that was cut or rewritten meanwhile is not counted as the old one. It reads in pieces and stops when the call is cancelled. It reads the whole file before the place, so it takes a moment on a file of a gigabyte. Fails for a relative path and for a path that is missing, unreadable, a folder, a pipe, a socket or a device.",
      input: Schema.Struct({
        path: Schema.String,
        before: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
        part: HeldBytes,
        since: Schema.optionalKey(
          Schema.Struct({
            ...HeldBytes.fields,
            offset: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
          }),
        ),
      }),
      output: CountAnswer,
    }),
  },
});
