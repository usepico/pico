import * as Predicate from "effect/Predicate";

// Between them they read every module: an import attribute may make one of a file with any name.
const loaders = ["ts", "tsx"] as const;

interface At {
  readonly line: number;
  readonly column: number;
}

const callIn = (error: unknown): At | undefined => {
  const all: ReadonlyArray<unknown> = error instanceof AggregateError ? error.errors : [error];
  for (const each of all)
    if (
      Predicate.hasProperty(each, "message") &&
      each.message === "Macros are disabled" &&
      Predicate.hasProperty(each, "position")
    )
      return each.position as At;
  return undefined;
};

// Where a file that is not in a package calls a Bun macro, found by Bun's own parser without a run of it.
// Bun runs none in a package, and Bun.build has no option that turns them off.
export const macrosRefused = (options: {
  readonly define: Readonly<Record<string, string>>;
  readonly isOurs: (file: string) => boolean;
  readonly shown: (file: string) => string;
}): Bun.BunPlugin => ({
  name: "macros-refused",
  setup: (build) => {
    // The types of Bun leave out that macro takes false.
    const parsers = loaders.map(
      (loader) =>
        new Bun.Transpiler({
          loader,
          target: "browser",
          define: options.define,
          ...({ macro: false } as object),
        }),
    );
    build.onLoad({ filter: /^(?!.*[/\\]node_modules[/\\])/u }, async ({ path }) => {
      if (options.isOurs(path)) return undefined;
      const source = await Bun.file(path).text();
      for (const parser of parsers) {
        try {
          parser.transformSync(source);
        } catch (error) {
          const at = callIn(error);
          if (at !== undefined)
            throw new Error(
              `${options.shown(path)}:${at.line}:${at.column}: calls a Bun macro, which runs while pico builds the page; a page half may call none`,
            );
        }
      }
      return undefined;
    });
  },
});
