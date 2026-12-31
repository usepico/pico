const esc = String.fromCharCode(27);
const token = new RegExp(`${esc}\\[38;5;(\\d+);48;5;(\\d+)m|(▄)|${esc}\\[0m`, "gu");

export const escape = esc;

// Rebuilds the picture a terminal draws from the printed lines, as grey pixels that a QR reader takes.
export const imageOf = (lines: ReadonlyArray<string>, scale = 4) => {
  const rows = lines.flatMap((line) => {
    const cells = [...line.matchAll(token)];
    let top = 231;
    let bottom = 231;
    const pairs: Array<[number, number]> = [];
    for (const [, fg, bg, block] of cells) {
      if (fg !== undefined && bg !== undefined) [top, bottom] = [Number(bg), Number(fg)];
      if (block !== undefined) pairs.push([top, bottom]);
    }
    return [pairs.map(([upper]) => upper), pairs.map(([, lower]) => lower)];
  });
  const width = (rows[0]?.length ?? 0) * scale;
  const data = new Uint8ClampedArray(width * rows.length * scale * 4);
  rows.forEach((row, y) =>
    row.forEach((colour, x) => {
      for (let dy = 0; dy < scale; dy++)
        for (let dx = 0; dx < scale; dx++) {
          const at = ((y * scale + dy) * width + x * scale + dx) * 4;
          data.fill(colour === 16 ? 0 : 255, at, at + 3);
          data[at + 3] = 255;
        }
    }),
  );
  return { data, width, height: rows.length * scale };
};
