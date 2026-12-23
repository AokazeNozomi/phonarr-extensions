import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

import JSZip from "jszip";
import { describe, expect, it, vi } from "vitest";

import {
  buildAllExtensions,
  validateSourceManifest,
} from "../scripts/build-extensions.mjs";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DIST_DIRECTORY = path.join(REPO_ROOT, "dist");

describe("extension packager", () => {
  it("builds deterministic dist/asmr-200.px and matching dist/index.json without _template", async () => {
    const firstIndex = await buildAllExtensions({
      rootDirectory: REPO_ROOT,
      distDirectory: DIST_DIRECTORY,
    });

    const archivePath = path.join(DIST_DIRECTORY, "asmr-200.px");
    const indexPath = path.join(DIST_DIRECTORY, "index.json");

    const firstArchiveBytes = await fs.readFile(archivePath);
    const firstSha256 = crypto.createHash("sha256").update(firstArchiveBytes).digest("hex");
    const parsedIndex = JSON.parse(await fs.readFile(indexPath, "utf8"));

    expect(parsedIndex.schemaVersion).toBe(1);
    expect(typeof parsedIndex.repository).toBe("string");
    expect(parsedIndex.extensions).toHaveLength(1);
    expect(firstIndex).toEqual(parsedIndex);

    const entry = parsedIndex.extensions[0];
    expect(entry).toEqual({
      id: "asmr-200",
      name: "ASMR-200",
      version: "0.1.0",
      downloadUrl: "./asmr-200.px",
      sha256: firstSha256,
      allowedHosts: [
        "api.asmr-200.com",
        "asmr-200.com",
        "*.asmr-200.com",
        "*.kiko-play-niptan.one",
      ],
      jpProxyPolicy: "fallback_403_451",
      contentRating: "adult",
      languages: ["ja", "en", "zh"],
      capabilities: ["browse", "search", "detail", "download_plan"],
    });

    const zip = await JSZip.loadAsync(firstArchiveBytes);
    const entryNames = Object.keys(zip.files).sort();
    expect(entryNames).toEqual([
      "Payload/filters.json",
      "Payload/main.js",
      "Payload/settings.json",
      "Payload/source.json",
    ]);

    const mainJs = await zip.file("Payload/main.js")!.async("string");
    const mockFetch = vi.fn(async (url: string) => {
      if (url.includes("/api/tracks/")) {
        return {
          status: 200,
          ok: true,
          url,
          headers: {},
          text: () => "[]",
          json: () => [
            {
              type: "folder",
              title: "FLAC",
              children: [
                {
                  type: "audio",
                  title: "01.flac",
                  mediaDownloadUrl: "https://cdn.kiko-play-niptan.one/01.flac",
                  size: 1024,
                },
              ],
            },
          ],
        };
      }
      if (url.includes("/api/work/")) {
        return {
          status: 200,
          ok: true,
          url,
          headers: {},
          text: () => "{}",
          json: () => ({ id: 123456, title: "Sandboxed Work" }),
        };
      }
      return {
        status: 200,
        ok: true,
        url,
        headers: {},
        text: () => "{}",
        json: () => ({
          works: [{ id: 123456, title: "Sandboxed Work" }],
          pagination: { currentPage: 1, pageSize: 20, totalCount: 1 },
        }),
      };
    });

    const sandbox: Record<string, unknown> = {
      phonarrHost: {
        fetch: mockFetch,
        getSettings: () => ({}),
      },
    };
    sandbox.globalThis = sandbox;
    vm.createContext(sandbox);
    vm.runInContext(mainJs, sandbox);

    expect(typeof sandbox.browse).toBe("function");
    expect(typeof sandbox.search).toBe("function");
    expect(typeof sandbox.getWorkDetail).toBe("function");
    expect(typeof sandbox.getDownloadPlan).toBe("function");

    const browseFn = sandbox.browse as () => Promise<{ items: Array<{ externalId: string }> }>;
    const detailFn = sandbox.getWorkDetail as (id: string) => Promise<{ title: string }>;
    const planFn = sandbox.getDownloadPlan as (
      id: string,
    ) => Promise<{ kind: string; files: Array<{ relativePath: string }> }>;

    const browseResult = await browseFn();
    expect(browseResult.items[0]?.externalId).toBe("RJ123456");

    const detailResult = await detailFn("RJ123456");
    expect(detailResult.title).toBe("Sandboxed Work");

    const planResult = await planFn("RJ123456");
    expect(planResult.kind).toBe("file_tree");
    expect(planResult.files[0]?.relativePath).toBe("FLAC/01.flac");

    // Verify byte-for-byte determinism across rebuilds
    const secondIndex = await buildAllExtensions({
      rootDirectory: REPO_ROOT,
      distDirectory: DIST_DIRECTORY,
    });
    expect(secondIndex.extensions[0]?.sha256).toBe(firstSha256);
    const secondArchiveBytes = await fs.readFile(archivePath);
    expect(secondArchiveBytes.equals(firstArchiveBytes)).toBe(true);
  });

  it("rejects invalid source.json manifests", () => {
    const valid = {
      id: "valid-ext",
      name: "Valid",
      version: "1.0.0",
      baseUrl: "https://api.example.com",
      allowedHosts: ["api.example.com"],
      jpProxyPolicy: "never",
      contentRating: "safe",
      languages: ["en"],
      capabilities: ["browse"],
    };

    expect(validateSourceManifest(valid, "valid-ext")).toEqual(valid);
    expect(() => validateSourceManifest(valid, "other-id")).toThrow("must match directory name");
    expect(() =>
      validateSourceManifest({ ...valid, jpProxyPolicy: "invalid" }, "valid-ext"),
    ).toThrow("jpProxyPolicy");
    expect(() =>
      validateSourceManifest({ ...valid, allowedHosts: [] }, "valid-ext"),
    ).toThrow("allowedHosts");
    expect(() =>
      validateSourceManifest({ ...valid, baseUrl: "ftp://example.com" }, "valid-ext"),
    ).toThrow("baseUrl");
    for (const forbiddenHost of [
      "127.0.0.1",
      "*.127.0.0.1",
      "foo.local",
      "svc.internal",
      "gw.home.arpa",
      "sub.localhost",
      "*.local",
      "*.internal",
    ]) {
      expect(() =>
        validateSourceManifest({ ...valid, allowedHosts: [forbiddenHost] }, "valid-ext"),
      ).toThrow("allowedHosts");
    }
  });
});
