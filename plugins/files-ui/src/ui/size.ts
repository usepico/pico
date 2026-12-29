export const sizeText = (bytes: number) =>
  bytes < 1000
    ? `${bytes} B`
    : bytes < 1e6
      ? `${(bytes / 1e3).toFixed(bytes < 1e4 ? 1 : 0)} kB`
      : bytes < 1e9
        ? `${(bytes / 1e6).toFixed(bytes < 1e7 ? 1 : 0)} MB`
        : `${(bytes / 1e9).toFixed(1)} GB`;

export const mebibytes = (bytes: number) => `${Number((bytes / 1048576).toFixed(1))} MiB`;
