export const releaseTargets = ["darwin-arm64", "windows-x64"] as const;

export const installers = ["install.sh", "install.ps1"] as const;

export const assetNames = (version: string, target: string) => {
  const archive = `pico-${version}-${target}.tar.gz`;
  return {
    archive,
    checksum: `${archive}.sha256`,
    blob: `pico-${version}-${target}.blob`,
    index: `pico-${version}-${target}.index.json.gz`,
  };
};

// Every file a complete release holds.
export const requiredAssets = (version: string): ReadonlyArray<string> => [
  ...installers,
  ...releaseTargets.flatMap((target) => Object.values(assetNames(version, target))),
];
