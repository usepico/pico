# Release files

Each release `<version>` (for example `2027.102.0`) publishes these assets. Nightly and the update pointer move only to a version that has all of them.

| Asset                                          | For                                                                                    |
| ---------------------------------------------- | -------------------------------------------------------------------------------------- |
| `install.sh`, `install.ps1`                    | A computer without pico. They download the archive.                                    |
| `pico-<version>-<target>.tar.gz` and `.sha256` | The whole version, `bin/`, `release/` and `app/`, for `darwin-arm64` or `windows-x64`. |
| `pico-<version>-<target>.blob`                 | Every distinct file of that archive, each gzipped by itself, one after the other.      |
| `pico-<version>-<target>.index.json.gz`        | Says which file is where in the blob.                                                  |

An installed pico reads the index, asks for the byte ranges of the files it lacks, and keeps the rest. The reader is `packages/release-blob`.

## The index

Gzipped JSON. Entries come in path order, every folder before what is in it. A file names its blob by position.

```json
{
  "entries": [
    { "path": "release", "type": "dir", "mode": 493 },
    { "path": "release/node_modules", "type": "dir", "mode": 493 },
    { "path": "release/node_modules/a", "type": "dir", "mode": 493 },
    { "path": "release/node_modules/b", "type": "link", "target": "a", "dir": true },
    { "path": "release/pico-runtime", "type": "file", "mode": 493, "blob": 0 }
  ],
  "blobs": [
    {
      "sha256": "9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08",
      "offset": 0,
      "length": 52031,
      "size": 141312
    }
  ]
}
```

`offset` and `length` are the file's bytes in the blob. `size` is its length unpacked.

## The update pointer

The release `update` holds one file, `version.json`, at a URL that never changes:

```
https://github.com/usepico/pico/releases/download/update/version.json
{"version":"2027.102.0"}
```

While nightly builds run, `scripts/release/pointer.ts` points it at the newest complete version. A request for the file answers 404 while a run replaces it (`gh release upload --clobber` deletes the old file first), and the next run puts it back. A reader treats 404 as "unknown for now" and a body as a version.

To withdraw a release, delete its tag as well as the release: a tag without a release is also what a broken publish leaves, so nightly and the pointer fail until it is gone.

### Moving the pointer by hand

Delete the `pointer.ts` step of the `nightly` job in `.github/workflows/release.yml`. Nightly keeps moving the installers. Then set the version:

```sh
printf '{"version":"2027.102.0"}' > version.json
gh release upload update version.json --clobber --repo usepico/pico
```
