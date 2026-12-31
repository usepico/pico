import * as Schema from "effect/Schema";

export const frameFile = "frame.html";

export const FrameReport = Schema.Union([
  Schema.Struct({ kind: Schema.tag("ready") }),
  Schema.Struct({ kind: Schema.tag("loaded") }),
  Schema.Struct({ kind: Schema.tag("pong") }),
  Schema.Struct({ kind: Schema.tag("height"), height: Schema.Finite }),
  Schema.Struct({ kind: Schema.tag("scroll"), top: Schema.Finite }),
  Schema.Struct({ kind: Schema.tag("open"), url: Schema.String }),
]);
export type FrameReport = typeof FrameReport.Type;

const externalSchemes = new Set(["http:", "https:", "mailto:"]);

export const externalAddress = (url: string): string | null => {
  const parsed = URL.parse(url);
  return parsed !== null && externalSchemes.has(parsed.protocol) ? parsed.href : null;
};

const Theme = {
  tokens: Schema.Record(Schema.String, Schema.String),
  scheme: Schema.String,
};

export const FrameCommand = Schema.Union([
  Schema.Struct({
    kind: Schema.tag("page"),
    html: Schema.String,
    scroll: Schema.Finite,
    mode: Schema.Literals(["content", "fill"]),
    font: Schema.NullOr(Schema.Uint8Array),
    ...Theme,
  }),
  Schema.Struct({ kind: Schema.tag("theme"), ...Theme }),
  Schema.Struct({ kind: Schema.tag("scroll"), top: Schema.Finite }),
  Schema.Struct({ kind: Schema.tag("ping") }),
]);
export type FrameCommand = typeof FrameCommand.Type;
