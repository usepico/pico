const marker = new TextEncoder().encode("%%EOF");
const tail = 1024;

// A PDF ends with %%EOF, which a cut one has not reached. Some programs fill up a file with zeros after it, or leave a
// few bytes of their own. An object after it is the start of a change that was added to the file.
export const isWhole = (data: Uint8Array) => {
  let end = data.length;
  while (end > 0 && data[end - 1] === 0) end -= 1;
  for (let at = end - marker.length; at >= 0 && at >= end - tail; at--)
    if (marker.every((byte, offset) => data[at + offset] === byte))
      return !/\d[\0\s]+\d+[\0\s]+obj/u.test(
        new TextDecoder("latin1").decode(data.subarray(at, end)),
      );
  return false;
};
