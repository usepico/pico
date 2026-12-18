import * as Schema from "effect/Schema";
import { Color } from "./color.ts";

const Dimension = Schema.Union([
  Schema.Finite,
  Schema.TemplateLiteral([Schema.Finite, "%"]),
  Schema.Literal("auto"),
]);
const flexAlign = ["flex-start", "flex-end", "center", "stretch", "baseline"] as const;

export const ViewStyle = Schema.Struct({
  flex: Schema.optionalKey(Schema.Finite),
  flexDirection: Schema.optionalKey(
    Schema.Literals(["row", "column", "row-reverse", "column-reverse"]),
  ),
  flexWrap: Schema.optionalKey(Schema.Literals(["wrap", "nowrap"])),
  flexGrow: Schema.optionalKey(Schema.Finite),
  flexShrink: Schema.optionalKey(Schema.Finite),
  alignItems: Schema.optionalKey(Schema.Literals(flexAlign)),
  alignSelf: Schema.optionalKey(Schema.Literals(["auto", ...flexAlign])),
  justifyContent: Schema.optionalKey(
    Schema.Literals([
      "flex-start",
      "flex-end",
      "center",
      "space-between",
      "space-around",
      "space-evenly",
    ]),
  ),
  gap: Schema.optionalKey(Schema.Finite),
  padding: Schema.optionalKey(Schema.Finite),
  paddingHorizontal: Schema.optionalKey(Schema.Finite),
  paddingVertical: Schema.optionalKey(Schema.Finite),
  margin: Schema.optionalKey(Schema.Finite),
  marginHorizontal: Schema.optionalKey(Schema.Finite),
  marginVertical: Schema.optionalKey(Schema.Finite),
  width: Schema.optionalKey(Dimension),
  height: Schema.optionalKey(Dimension),
  minWidth: Schema.optionalKey(Dimension),
  maxWidth: Schema.optionalKey(Dimension),
  minHeight: Schema.optionalKey(Dimension),
  maxHeight: Schema.optionalKey(Dimension),
  aspectRatio: Schema.optionalKey(Schema.Finite),
  position: Schema.optionalKey(Schema.Literals(["relative", "absolute"])),
  top: Schema.optionalKey(Dimension),
  right: Schema.optionalKey(Dimension),
  bottom: Schema.optionalKey(Dimension),
  left: Schema.optionalKey(Dimension),
  zIndex: Schema.optionalKey(Schema.Int),
  overflow: Schema.optionalKey(Schema.Literals(["visible", "hidden"])),
  backgroundColor: Schema.optionalKey(Color),
  borderColor: Schema.optionalKey(Color),
  borderWidth: Schema.optionalKey(Schema.Finite),
  borderRadius: Schema.optionalKey(Schema.Union([Schema.Finite, Schema.Literal("$radius")])),
  opacity: Schema.optionalKey(Schema.Finite),
  cursor: Schema.optionalKey(
    Schema.Literals(["default", "pointer", "grab", "grabbing", "col-resize", "row-resize"]),
  ),
});
export type ViewStyle = typeof ViewStyle.Type;

export const TextStyle = Schema.Struct({
  ...ViewStyle.fields,
  color: Schema.optionalKey(Color),
  fontFamily: Schema.optionalKey(Schema.Literals(["$font-sans", "$font-mono"])),
  fontSize: Schema.optionalKey(Schema.Finite),
  fontWeight: Schema.optionalKey(Schema.Literals(["400", "500", "600", "700"])),
  fontStyle: Schema.optionalKey(Schema.Literals(["normal", "italic"])),
  lineHeight: Schema.optionalKey(Schema.Finite),
  textAlign: Schema.optionalKey(Schema.Literals(["auto", "left", "right", "center"])),
  textDecorationLine: Schema.optionalKey(Schema.Literals(["none", "underline", "line-through"])),
});
export type TextStyle = typeof TextStyle.Type;
