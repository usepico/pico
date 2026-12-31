// Files that a system's default handler runs, installs, loads, mounts, or follows to another target. Derived from
// Chromium's download_file_types.asciipb, without the documents and data it lists for other reasons.
const words = (text: string) => text.trim().split(/\s+/);

const everywhere = words(`
  sh bash zsh fish csh ksh tcsh shar
  py pyw pyc pyo pyz pyzw pl rb rbw
  jar jnlp class oxt
`);

const byPlatform = {
  darwin: words(`
    command tool terminal scpt scptd applescript osas osax
    webloc inetloc fileloc ftploc atloc url afploc vncloc mailloc newsloc nslloc crwebloc
    pkg mpkg
    dmg dmgpart smi sparseimage sparsebundle udif ndif img cdr dvdr toast iso asif dc42 diskcopy42 imgpart
    action workflow wflow caction service seplugin definition shortcut
    mobileconfig configprofile internetconnect networkconnect provisionprofile mobile
    dylib term ipa
  `),
  linux: words(`
    desktop kdelnk deb udeb rpm spm run appimage
    flatpak xdgapp flatpakref flatpakrepo snap
    exe msi bat lnk url
  `),
  win32: words(`
    exe com bat cmd pif scr cpl msc mmc dll drv sys ocx
    lnk url website shb shs scf library-ms search-ms
    msi msp mst msix appx msixbundle appxbundle appinstaller
    ps1 ps2 psc1 psc2 msh msh1 msh2
    vbs vbe vbscript js jse ws wsf wsh wsc sct hta
    reg inf chm hlp xll iqy pyd gadget application xbap
    appref-ms settingcontent-ms diagcab diagcfg diagpkg
    iso img vhd vhdx
    mad maf mag mam maq mar mas mat mav maw
  `),
};

type Kind = keyof typeof byPlatform;

const kindOf = (platform: NodeJS.Platform): Kind =>
  platform === "darwin" || platform === "win32" ? platform : "linux";

const tables = {
  darwin: new Set([...everywhere, ...byPlatform.darwin]),
  linux: new Set([...everywhere, ...byPlatform.linux]),
  win32: new Set([...everywhere, ...byPlatform.win32]),
};

// Windows drops the dots and spaces at the end of a name, and Chromium's list is lower case.
const extensionOf = (name: string) => {
  const kept = name.replace(/[. ]+$/, "");
  const dot = kept.lastIndexOf(".");
  return dot > 0 ? kept.slice(dot + 1).toLowerCase() : null;
};

// Windows runs `foo.exe` that lies beside `foo`, so a name without an extension may run there.
export const runsByName = (platform: NodeJS.Platform, name: string) => {
  const extension = extensionOf(name);
  return extension === null ? platform === "win32" : tables[kindOf(platform)].has(extension);
};

const startsWith = (head: Uint8Array, text: string) =>
  text.length <= head.length &&
  head.subarray(0, text.length).every((byte, at) => byte === text.charCodeAt(at));

// A system that goes by content: Linux runs a Windows program through Wine by what its first bytes say,
// and macOS follows a Finder alias to its target.
export const runsByContent = (platform: NodeJS.Platform, head: Uint8Array) => {
  switch (kindOf(platform)) {
    case "linux":
      return startsWith(head, "MZ");
    case "darwin":
      return startsWith(head, "book\0\0\0\0mark");
    case "win32":
      return false;
  }
};

export const headBytes = 16;
