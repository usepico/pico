import * as Schema from "effect/Schema";

export const PanelId = Schema.String.pipe(Schema.brand("PanelId"));
export type PanelId = typeof PanelId.Type;
