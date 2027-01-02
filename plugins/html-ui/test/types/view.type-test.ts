// Compiled by `bun run typecheck` and never run.
import type { HtmlView } from "@usepico/html-ui/api";

type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;

export const topIsInPixels: Same<(typeof HtmlView.props.Type)["top"], number | undefined> = true;
