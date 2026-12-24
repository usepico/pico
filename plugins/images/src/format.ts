const ascii = (text: string) => Array.from(text, (char) => char.charCodeAt(0));

const signatures: ReadonlyArray<readonly [string, ReadonlyArray<number | undefined>]> = [
  ["PNG", [0x89, ...ascii("PNG\r\n"), 0x1a, 0x0a]],
  ["JPEG", [0xff, 0xd8, 0xff]],
  ["GIF", ascii("GIF87a")],
  ["GIF", ascii("GIF89a")],
  ["WebP", [...ascii("RIFF"), undefined, undefined, undefined, undefined, ...ascii("WEBP")]],
];

export const signatureLength = Math.max(...signatures.map(([, signature]) => signature.length));

export const imageFormat = (head: Uint8Array) =>
  signatures.find(([, signature]) =>
    signature.every((byte, index) => byte === undefined || head[index] === byte),
  )?.[0];
