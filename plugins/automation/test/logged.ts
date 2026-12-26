import * as Effect from "effect/Effect";
import * as Logger from "effect/Logger";
import type * as LogLevel from "effect/LogLevel";
import * as References from "effect/References";

interface Line {
  readonly level: LogLevel.LogLevel;
  readonly text: string;
  readonly execution: unknown;
}

// Runs an effect that collects what is logged under it into lines.
export const logged = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.suspend(() => {
    const lines: Array<Line> = [];
    const logger = Logger.make<unknown, void>(({ fiber, logLevel, message }) => {
      lines.push({
        level: logLevel,
        text: String(Array.isArray(message) ? message[0] : message),
        execution: fiber.getRef(References.CurrentLogAnnotations)["execution"],
      });
    });
    return Effect.map(Effect.provide(effect, Logger.layer([logger])), (value) => ({
      value,
      lines,
    }));
  });
