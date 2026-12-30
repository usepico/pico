import * as Duration from "effect/Duration";
import * as Schema from "effect/Schema";
import { Action, Plugin } from "@usepico/kernel-api";
import { SessionId } from "@usepico/transcript/api";

export { imageFormat, signatureLength } from "./format.ts";

export const imageEmbedType = "pico/images-ui/image";

export const sourceLimit = 20 * 1024 * 1024;

const Mime = Schema.Literals(["image/png", "image/jpeg"]);

export const ImageHash = Schema.String.check(
  Schema.isPattern(/^[0-9a-f]{64}$/u, { expected: "a sha256 in lowercase hex" }),
).pipe(Schema.brand("ImageHash"));

export const ImageRef = Schema.Struct({
  session: SessionId,
  hash: ImageHash,
  mime: Mime,
  width: Schema.Int,
  height: Schema.Int,
});
export type ImageRef = typeof ImageRef.Type;

export const ImagesApi = Plugin.api("pico/images", {
  actions: {
    add: Action.define({
      description:
        "Keep an image for a session and answer its reference, which pico/images/read turns back into bytes until the session is deleted. Takes a PNG, JPEG, GIF or WebP; of an animated GIF or PNG it keeps the first frame. Encodes every image again, as an upright PNG or JPEG of at most 1568 pixels a side and about 500 KB, scaled down when it is larger. The same image added to a session again answers the same reference. Works for an archived session. Fails, keeping nothing, with `no session has the id <session>` when the session does not exist or a delete of it has started, also one that failed. Fails, keeping nothing, with a message such as `the image could not be decoded` when the image is over 20 MiB, has more than 67108864 pixels, is broken, or is an animated WebP or an Apple CgBI PNG.",
      timeout: Duration.minutes(1),
      input: Schema.Struct({ session: SessionId, data: Schema.Uint8ArrayFromBase64 }),
      output: Schema.Struct({
        ...ImageRef.fields,
        source: Schema.optionalKey(
          Schema.Struct({ width: Schema.Int, height: Schema.Int }).annotate({
            description:
              "The upright size of the image given, when the one kept is smaller. It is not part of the reference",
          }),
        ),
      }),
    }),
    read: Action.define({
      description:
        "Read the bytes of an image pico/images/add kept. Fails when its file is missing or damaged, with the same message each time.",
      input: Schema.Struct({ session: SessionId, hash: ImageHash }),
      output: Schema.Struct({ mime: Mime, data: Schema.Uint8ArrayFromBase64 }),
    }),
    "read-file": Action.define({
      description:
        "Read an image file by its path, as the reader pico/images registers with pico/files-tools/readers; pico/images/read reads an image pico/images/add already kept. Keeps the image for the session as add does, and answers its reference beside a line with the file's format and size. Answers null when path is not absolute or its file is not a PNG, JPEG, GIF or WebP. Fails, naming path, without a session and when add refuses the image, as it does for a session that does not exist.",
      timeout: Duration.minutes(1),
      input: Schema.Struct({
        path: Schema.String,
        raw: Schema.Boolean.annotate({ description: "Changes nothing: an image has no text" }),
        session: Schema.optionalKey(Schema.String),
      }),
      output: Schema.NullOr(Schema.Struct({ text: Schema.String, images: Schema.Array(ImageRef) })),
    }),
  },
});
