// Compiled by `bun run typecheck` and never run.
import type { SessionRow } from "../../src/api.ts";

declare const props: typeof SessionRow.props.Type;

export const says: boolean = props.showsWorkspace;
