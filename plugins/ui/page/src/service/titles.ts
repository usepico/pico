import type * as Context from "effect/Context";
import * as Stream from "effect/Stream";
import type * as Query from "effect/ui/Query";
import type { UiPlugin } from "@usepico/ui/client";

// A title of a loaded plugin, with all its stream needs.
export interface OwnTitle {
  readonly key: string;
  readonly of: string | ((props: unknown) => Stream.Stream<string, unknown>);
}

export const titlesIn = (
  titles: ReadonlyArray<UiPlugin.Title>,
  context: Context.Context<UiPlugin.Services | Query.Cache>,
): ReadonlyArray<OwnTitle> =>
  titles.map(({ key, of }) => ({
    key,
    of: typeof of === "string" ? of : (props) => Stream.provideContext(of(props), context),
  }));
