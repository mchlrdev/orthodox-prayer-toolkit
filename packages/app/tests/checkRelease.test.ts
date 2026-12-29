// @vitest-environment node
import { describe, expect, it } from "vitest";
// @ts-expect-error a plain script of the repository
import { releaseProblems } from "../../../scripts/check-release.mjs";

const v = "1.2.3";
const electron = [
  `Orthodox-Prayer-Toolkit-${v}-arm64.dmg`,
  `Orthodox-Prayer-Toolkit-${v}-arm64.zip`,
  `Orthodox-Prayer-Toolkit-${v}-x64.dmg`,
  `Orthodox-Prayer-Toolkit-${v}-x64.zip`,
  `Orthodox-Prayer-Toolkit-Setup-${v}.exe`,
  `Orthodox-Prayer-Toolkit-${v}-x86_64.AppImage`,
  "latest-mac.yml",
  "latest.yml",
  "latest-linux.yml",
];
const n = `Orthodox-Prayer-Toolkit-Native-${v}`;
const mac = [`${n}-arm64.dmg`, `${n}-x64.dmg`, `${n}-macos-aarch64.tar.gz`, `${n}-macos-x86_64.tar.gz`, "latest.json", "latest.json.sig"];
const manifest = (keys: string[], files: string[]) => ({
  version: v,
  platforms: Object.fromEntries(keys.map((key, i) => [key, { url: `https://h/v${v}/${files[i]}` }])),
});
const macManifest = manifest(["macos-aarch64", "macos-x86_64"], [mac[2]!, mac[3]!]);

describe("what a release must hold", () => {
  it("is content with the old app, both Mac apps and the signed manifest", () => {
    expect(releaseProblems([...electron, ...mac], macManifest, v)).toEqual([]);
  });

  it("asks for the old app's files, which late updaters need", () => {
    const names = [...electron, ...mac].filter((name) => name !== "latest.yml" && !name.endsWith("arm64.zip"));
    expect(releaseProblems(names, macManifest, v)).toHaveLength(2);
  });

  it("asks for both Macs in the manifest, the right version and files that are there", () => {
    const one = manifest(["macos-aarch64"], [mac[2]!]);
    expect(releaseProblems([...electron, ...mac], one, v).join()).toMatch(/macos-x86_64/);
    expect(releaseProblems([...electron, ...mac], { ...macManifest, version: "1.0.0" }, v).join()).toMatch(/version/);
    const gone = manifest(["macos-aarch64", "macos-x86_64", "windows-x86_64-setup"], [mac[2]!, mac[3]!, `${n}-windows-x86_64-setup.exe`]);
    expect(releaseProblems([...electron, ...mac], gone, v).join()).toMatch(/windows-x86_64-setup\.exe/);
  });
});
