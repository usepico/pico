import * as Effect from "effect/Effect";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Query from "effect/ui/Query";
import type * as Html from "effect/ui/html/Html";
import { icon, Layout, UiPlugin } from "@usepico/ui/client";
import { Page, WorkspacesUi } from "../../api.ts";
import { opener } from "../rows.ts";
import { TreeMessage } from "../tree-model.ts";
import styles from "../tree.module.css";

const ShownPage = Schema.Struct({
  ...Page.fields,
  title: Schema.String,
  props: Schema.Unknown,
});
type ShownPage = typeof ShownPage.Type;

export class PagesQuery extends Query.StreamService<PagesQuery>()("pico/workspaces-ui/Pages", {
  success: Schema.Array(ShownPage),
  error: Schema.Never,
}) {}

// The pages hook's value, run again each time the UI plugins change, with the title and props of each page's tab.
export const pages = PagesQuery.toLayer(
  Effect.gen(function* () {
    const run = yield* WorkspacesUi.hooks.pages.runner;
    const loaded = yield* UiPlugin.Loaded;
    return () =>
      Stream.zipLatest(run(Stream.succeed<ReadonlyArray<Page>>([])), loaded.changes).pipe(
        Stream.map(([listed, { tabs }]) =>
          listed.flatMap((page): ReadonlyArray<ShownPage> => {
            const tab = tabs.find(({ feature }) => feature === page.feature);
            return tab === undefined ? [] : [{ ...page, title: tab.title, props: tab.props }];
          }),
        ),
      );
  }),
);

export const shownPages = (result: AsyncResult.AsyncResult<ReadonlyArray<ShownPage>, never>) =>
  AsyncResult.getOrElse(result, (): ReadonlyArray<ShownPage> => []);

export const pageButtons = (h: Html.H<typeof TreeMessage.Type>, listed: ReadonlyArray<ShownPage>) =>
  h.ul
    .key("pages")
    .class(styles.pages)
    .children(
      listed.map(({ feature, props, icon: name, title }) =>
        h.li
          .key(feature)
          .class(styles.listed)
          .children(
            opener(h, ({ where }) => TreeMessage.ClickedPage({ feature, props, where }))
              .class(styles.page)
              .attr("title", title)
              .attr("data-testid", "workspaces-ui/page-entry")
              .children(icon(h, name, styles.icon), h.span.class(styles.name).children(title)),
          ),
      ),
    );

export const openPage = ({
  feature,
  props,
  where,
}: Extract<typeof TreeMessage.Type, { readonly _tag: "ClickedPage" }>) =>
  Layout.make({ feature, props, where: where === "beside" ? "beside" : "reveal" });
