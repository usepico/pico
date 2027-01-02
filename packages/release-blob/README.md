# @usepico/release-blob

Packs a release's files into one blob and an index, and rebuilds a version's folders from them, so that a computer that has an older version fetches only the files that changed.

```ts
const index = decodeIndex(await readFile("pico-2027.101.0-darwin-arm64.index.json.gz"));
const result = await rebuild({
  index,
  readBlob: (offset, length) => fetchRange(blobUrl, offset, length),
  parts: [{ prefix: "release", into: "versions/2027.101.0", installed: "versions/2026.1231.1" }],
});
console.log(result);
```

```
{ requests: 3, blobBytes: 3114653, fetched: 459, reused: 12417 }
```

## How it behaves

- `pack` gzips each distinct file by itself and joins the results in path order. Packing one stage twice writes the same bytes.
- `rebuild` reads byte ranges through your function: requests of at most 32 MiB, four at once. A larger file is one request, up to 108.8 MB in 2027.101.0.
- A file of `installed` is reused only when its SHA-256 matches. An unreadable one is not reused.
- It builds each part in `<into>.partial` and renames it into place last. An existing `into` is refused. Links come after files.
- An error is a `ReleaseBlobError` whose `file` is the path that failed.

## Watch out

- `<into>.partial` belongs to this module, and a rebuild removes what it finds there. Rebuild one destination at a time.
- `installed` files that cannot be read or copied, or whose bytes differ, are fetched from the blob. A missing `installed` folder holds nothing to reuse.
- Parts are renamed one after the other. A crash between two renames leaves the earlier parts in place.
- A changed gzip header byte passes when the unpacked file still equals its SHA-256.
- `decodeIndex` refuses paths that clash on Windows or a case-insensitive file system, and a link that can leave its top folder.
- The file formats and URLs are in `scripts/release/README.md`.
