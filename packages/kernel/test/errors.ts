import * as Cause from "effect/Cause";
import * as Logger from "effect/Logger";
import type { Lines } from "./plugins.ts";

export const errors = (logs: Lines) =>
  Logger.layer([
    Logger.make<unknown, void>(({ logLevel, message, cause }) => {
      if (logLevel === "Error")
        logs.push(
          `${String(Array.isArray(message) ? message[0] : message)}: ${Cause.prettyErrors(cause)
            .map((error) => error.message)
            .join("; ")}`,
        );
    }),
  ]);
