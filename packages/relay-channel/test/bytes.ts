// The same bytes on every run, which deflate cannot shrink.
export const incompressible = (length: number): Uint8Array => {
  let state = 0x9e3779b9;
  return new Uint8Array(length).map(() => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return state & 0xff;
  });
};
