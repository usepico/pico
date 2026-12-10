import * as Logger from "effect/Logger";
import type { Lines } from "./plugins.ts";

export const warnings = (logs: Lines) =>
  Logger.layer([
    Logger.make<unknown, void>(({ logLevel, message }) => {
      if (logLevel === "Warn") logs.push(String(Array.isArray(message) ? message[0] : message));
    }),
  ]);
