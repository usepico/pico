import * as Effect from "effect/Effect";

export interface NotDrawn {
  readonly message: string;
  readonly where: string;
}

// pele is loaded on the first diagram a reply holds, so the daemon starts without it.
export const notDrawn = (text: string): Effect.Effect<NotDrawn | undefined> =>
  Effect.promise(() => import("pele")).pipe(
    Effect.map(({ PeleError, render }) => {
      try {
        render(text, { links: false, images: false });
        return undefined;
      } catch (error) {
        return {
          message: error instanceof Error ? error.message : String(error),
          where:
            error instanceof PeleError
              ? `${error.code} error in ${error.mermaidType ?? "no known diagram type"}${error.line > 0 ? ` at line ${error.line}, column ${error.column}` : ""}`
              : "the renderer failed",
        };
      }
    }),
  );
