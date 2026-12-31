import { correction, generate } from "lean-qr";

const quietZone = 4;
const black = 16;
const white = 231;

const reset = "\u001b[0m";
const colours = (top: number, bottom: number) => `\u001b[38;5;${bottom};48;5;${top}m`;

// One line per two rows of modules, each cell a lower half block: the bottom module is its foreground
// and the top one its background. Fonts that draw the block themselves leave stripes of the other
// colour along the cell's upper edge, which hurt a reader less on the lower block.
export const terminalCode = (text: string): ReadonlyArray<string> => {
  const code = generate(text, { minCorrectionLevel: correction.L });
  const span = code.size + quietZone * 2;
  const shade = (x: number, y: number) => {
    const [column, row] = [x - quietZone, y - quietZone];
    const dark = column >= 0 && row >= 0 && column < code.size && row < code.size;
    return dark && code.get(column, row) ? black : white;
  };
  return Array.from({ length: Math.ceil(span / 2) }, (_, line) => {
    let drawn = "";
    let previous = "";
    for (let x = 0; x < span; x++) {
      const next = colours(shade(x, line * 2), shade(x, line * 2 + 1));
      drawn += (next === previous ? "" : next) + "▄";
      previous = next;
    }
    return drawn + reset;
  });
};
