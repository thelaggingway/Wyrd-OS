import { expect, test } from "bun:test";
import { minGitPin } from "./cli-pins";

test.each([
  ["v2.56.1.windows.1", "2.56.1"],
  ["v2.56.1.windows.2", "2.56.1.2"],
])("MinGit %s uses the published archive names and hashes", (tag, version) => {
  const assets = new Map(
    ["64-bit", "arm64"].map((arch, i) => {
      const name = `MinGit-${version}-${arch}.zip`;
      return [name, { url: `https://example.com/${name}`, sha256: String(i).repeat(64) }];
    }),
  );
  const pin = minGitPin({ tag, assets });
  expect(pin.version).toBe(version);
  expect(pin.builds["win32-x64"]?.hash.value).toBe("0".repeat(64));
  expect(pin.builds["win32-arm64"]?.hash.value).toBe("1".repeat(64));
});

test("MinGit rejects a release without both verified builds", () => {
  expect(() => minGitPin({ tag: "v2.56.1.windows.2", assets: new Map() })).toThrow("no MinGit-2.56.1.2-64-bit.zip");
});
