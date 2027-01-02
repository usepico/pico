import { createGunzip, gunzipSync, gzipSync } from "node:zlib";

export const compress = (bytes: Uint8Array): Uint8Array => gzipSync(bytes, { level: 9 });

export const decompressor = () => createGunzip();

export const decompress = (bytes: Uint8Array, maxOutputLength: number): Uint8Array =>
  gunzipSync(bytes, { maxOutputLength });
