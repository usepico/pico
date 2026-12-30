import { describe, expect, it } from "@effect/vitest";
import { bundleIdentifier, renamedPlist } from "@usepico/ui-desktop/package-app";

const electronPlist = `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0">
<dict>
	<key>CFBundleDisplayName</key>
	<string>Electron</string>
	<key>CFBundleExecutable</key>
	<string>Electron</string>
	<key>CFBundleIdentifier</key>
	<string>com.github.Electron</string>
	<key>CFBundleName</key>
	<string>Electron</string>
	<key>CFBundleShortVersionString</key>
	<string>45.8.2</string>
	<key>CFBundleVersion</key>
	<string>45.8.2</string>
	<key>NSMainNibFile</key>
	<string>MainMenu</string>
</dict>
</plist>
`;

const valueOf = (xml: string, key: string) =>
  new RegExp(`<key>${key}</key>\\s*<string>([^<]*)</string>`, "u").exec(xml)?.[1];

describe("renamedPlist", () => {
  it("names the app pico at the release's version, with an identifier of its own and the executable the package renames", () => {
    const xml = renamedPlist(electronPlist, "2026.1231.0");
    expect(
      Object.fromEntries(
        [
          "CFBundleDisplayName",
          "CFBundleName",
          "CFBundleExecutable",
          "CFBundleIdentifier",
          "CFBundleShortVersionString",
          "CFBundleVersion",
          "NSMainNibFile",
        ].map((key) => [key, valueOf(xml, key)]),
      ),
    ).toStrictEqual({
      CFBundleDisplayName: "pico",
      CFBundleName: "pico",
      CFBundleExecutable: "pico",
      CFBundleIdentifier: "com.usepico.pico.desktop",
      CFBundleShortVersionString: "2026.1231.0",
      CFBundleVersion: "2026.1231.0",
      NSMainNibFile: "MainMenu",
    });
    expect(bundleIdentifier).not.toBe("com.github.Electron");
  });

  it("fails on a plist that lacks a key it must set", () => {
    expect(() =>
      renamedPlist(electronPlist.replace("CFBundleVersion", "CFBundleBuild"), "1"),
    ).toThrow("Info.plist has no CFBundleVersion");
  });
});
