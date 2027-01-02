import * as Schema from "effect/Schema";
import { colorTokens, type Colors } from "../../layer/bridge.ts";

const Byte = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 255 }));
const Rgb = Schema.Tuple([Byte, Byte, Byte]);

const ColorsOfPage = Schema.Struct({
  sidebar: Rgb,
  foreground: Rgb,
  "muted-foreground": Rgb,
  accent: Rgb,
  popover: Rgb,
  "popover-foreground": Rgb,
  border: Rgb,
  ring: Rgb,
  destructive: Rgb,
}) satisfies Schema.Codec<Colors, unknown>;

// The colors a page sent, when each is three whole numbers from 0 to 255 and no token is missing or added.
export const decodeColors = (value: unknown): Colors | undefined => {
  if (typeof value !== "object" || value === null) return undefined;
  if (Object.keys(value).length !== colorTokens.length) return undefined;
  const decoded = Schema.decodeUnknownOption(ColorsOfPage)(value);
  return decoded._tag === "Some" ? decoded.value : undefined;
};

export const RoomSays = Schema.Struct({ start: Schema.Boolean, end: Schema.Boolean });
export const decodeRoomSays = Schema.decodeUnknownOption(RoomSays);
