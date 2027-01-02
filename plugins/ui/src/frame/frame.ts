import * as Schema from "effect/Schema";

export const frameFile = "frame.html";

const externalSchemes = new Set(["http:", "https:", "mailto:"]);

const isExternalAddress = Schema.makeFilter((url: string) => {
  const parsed = URL.parse(url);
  return parsed !== null && externalSchemes.has(parsed.protocol);
});

export const FrameReport = Schema.Union([
  Schema.Struct({ kind: Schema.tag("ready") }),
  Schema.Struct({ kind: Schema.tag("loaded") }),
  Schema.Struct({ kind: Schema.tag("pong"), top: Schema.Finite }),
  Schema.Struct({ kind: Schema.tag("height"), height: Schema.Finite }),
  Schema.Struct({ kind: Schema.tag("scroll"), top: Schema.Finite, reader: Schema.Boolean }),
  Schema.Struct({ kind: Schema.tag("open"), url: Schema.String.check(isExternalAddress) }),
]);
export type FrameReport = typeof FrameReport.Type;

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
