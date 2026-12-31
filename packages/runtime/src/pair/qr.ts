import { correction, generate } from "lean-qr";

const quietZone = 4;
const black = 16;
const white = 231;

const reset = "\u001b[0m";
const colours = (top: number, bottom: number) => `\u001b[38;5;${top};48;5;${bottom}m`;

// One line per two rows of modules, each cell an upper half block: the top module is its foreground
// and the bottom one its background.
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
      drawn += (next === previous ? "" : next) + "▀";
      previous = next;
    }
    return drawn + reset;
  });
};
