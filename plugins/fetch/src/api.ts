import * as Duration from "effect/Duration";
import { ReaderAnswer, ReaderInput } from "@usepico/files-tools/api";
import { Action, Plugin } from "@usepico/kernel-api";
import { conversionLimit, downloadLimits } from "./limits.ts";

export const FetchApi = Plugin.api("pico/fetch", {
  actions: {
    read: Action.define({
      description: `Download an http or https URL to a file and answer the file's path, as the reader pico/fetch registers with pico/files-tools/readers; to show a URL page by page, call pico/files-tools/read. Turns HTML into markdown of the page's main content and indents JSON; raw keeps both as the server sent them. When the main content leaves out text of the page, the file's first line says so and names a second file beside it, the whole page as markdown. Text is stored as UTF-8, and every other type byte for byte, under the file ending its Content-Type or URL names. Each call sends a new request and writes new files. They stay until their session is deleted; without a session, until a later such call finds them over an hour old. Answers null when path does not start with http:// or https://. Fails, naming path and keeping no file, when the server does not answer with a 2xx status and at most ${downloadLimits.megabytes} MB within ${downloadLimits.seconds} seconds, after ${downloadLimits.redirects} redirects at most, or when the conversion fails or takes over ${conversionLimit.seconds} seconds. Runs no JavaScript.`,
      // Past the download and the conversion together, so that their own messages come first.
      timeout: Duration.seconds(downloadLimits.seconds + conversionLimit.seconds + 5),
      input: ReaderInput,
      output: ReaderAnswer,
    }),
  },
});
