import crypto from "node:crypto";
import fs from "node:fs/promises";
import { isIP } from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";

import * as esbuild from "esbuild";
import JSZip from "jszip";

const DEFAULT_ROOT_DIRECTORY = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);

const DEFAULT_REPOSITORY_URL = "https://github.com/AokazeNozomi/phonarr-extensions";
const DETERMINISTIC_ZIP_DATE = new Date("1980-01-01T00:00:00.000Z");

const EXTENSION_ID_PATTERN = /^[a-z0-9][a-z0-9-]*$/;
const SEMVER_PATTERN = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;
const HOST_PATTERN = /^(?:\*\.)?[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/i;

const VALID_JP_PROXY_POLICIES = new Set(["never", "fallback_403_451", "always"]);
const VALID_CONTENT_RATINGS = new Set(["safe", "suggestive", "adult"]);
const VALID_CAPABILITIES = new Set(["browse", "search", "detail", "download_plan"]);
const RESERVED_INTERNAL_SUFFIXES = ["localhost", "local", "internal", "home.arpa"];

function assertNonEmptyString(value, fieldName, sourceDirectory) {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new Error(`[${sourceDirectory}] Invalid "${fieldName}": expected a non-empty string.`);
  }
  return value.trim();
}

function assertNonEmptyStringArray(value, fieldName, sourceDirectory) {
  if (!Array.isArray(value) || value.length === 0) {
    throw new Error(
      `[${sourceDirectory}] Invalid "${fieldName}": expected a non-empty array of strings.`,
    );
  }
  return value.map((entry, index) => {
    if (typeof entry !== "string" || entry.trim().length === 0) {
      throw new Error(
        `[${sourceDirectory}] Invalid "${fieldName}[${index}]": expected a non-empty string.`,
      );
    }
    return entry.trim();
  });
}

/** Validate a parsed `source.json` manifest and return a normalized copy. */
export function validateSourceManifest(raw, expectedId) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error(`[${expectedId}] source.json must be a JSON object.`);
  }

  const id = assertNonEmptyString(raw.id, "id", expectedId);
  if (!EXTENSION_ID_PATTERN.test(id)) {
    throw new Error(
      `[${expectedId}] Invalid "id" ("${id}"): must match ${EXTENSION_ID_PATTERN}.`,
    );
  }
  if (id !== expectedId) {
    throw new Error(
      `[${expectedId}] Manifest "id" ("${id}") must match directory name ("${expectedId}").`,
    );
  }

  const name = assertNonEmptyString(raw.name, "name", expectedId);
  const version = assertNonEmptyString(raw.version, "version", expectedId);
  if (!SEMVER_PATTERN.test(version)) {
    throw new Error(
      `[${expectedId}] Invalid "version" ("${version}"): expected semver (e.g. "0.1.0").`,
    );
  }

  const baseUrl = assertNonEmptyString(raw.baseUrl, "baseUrl", expectedId);
  let parsedBaseUrl;
  try {
    parsedBaseUrl = new URL(baseUrl);
  } catch {
    throw new Error(`[${expectedId}] Invalid "baseUrl" ("${baseUrl}"): must be a valid URL.`);
  }
  if (parsedBaseUrl.protocol !== "https:" && parsedBaseUrl.protocol !== "http:") {
    throw new Error(
      `[${expectedId}] Invalid "baseUrl" protocol ("${parsedBaseUrl.protocol}"): expected http: or https:.`,
    );
  }

  const allowedHosts = assertNonEmptyStringArray(raw.allowedHosts, "allowedHosts", expectedId);
  for (const host of allowedHosts) {
    if (!HOST_PATTERN.test(host)) {
      throw new Error(
        `[${expectedId}] Invalid host entry in "allowedHosts": "${host}".`,
      );
    }
    const bare = (host.startsWith("*.") ? host.slice(2) : host)
      .toLowerCase()
      .replace(/\.$/, "");
    if (isIP(bare) !== 0) {
      throw new Error(
        `[${expectedId}] IP literal is forbidden in "allowedHosts": "${host}".`,
      );
    }
    if (
      RESERVED_INTERNAL_SUFFIXES.some(
        (suffix) => bare === suffix || bare.endsWith(`.${suffix}`),
      )
    ) {
      throw new Error(
        `[${expectedId}] Reserved internal host is forbidden in "allowedHosts": "${host}".`,
      );
    }
  }

  const jpProxyPolicy = assertNonEmptyString(raw.jpProxyPolicy, "jpProxyPolicy", expectedId);
  if (!VALID_JP_PROXY_POLICIES.has(jpProxyPolicy)) {
    throw new Error(
      `[${expectedId}] Invalid "jpProxyPolicy" ("${jpProxyPolicy}"): expected one of ${[...VALID_JP_PROXY_POLICIES].join(", ")}.`,
    );
  }

  const contentRating = assertNonEmptyString(raw.contentRating, "contentRating", expectedId);
  if (!VALID_CONTENT_RATINGS.has(contentRating)) {
    throw new Error(
      `[${expectedId}] Invalid "contentRating" ("${contentRating}"): expected one of ${[...VALID_CONTENT_RATINGS].join(", ")}.`,
    );
  }

  const languages = assertNonEmptyStringArray(raw.languages, "languages", expectedId);
  const capabilities = assertNonEmptyStringArray(raw.capabilities, "capabilities", expectedId);
  for (const capability of capabilities) {
    if (!VALID_CAPABILITIES.has(capability)) {
      throw new Error(
        `[${expectedId}] Invalid capability "${capability}": expected one of ${[...VALID_CAPABILITIES].join(", ")}.`,
      );
    }
  }

  const normalized = {
    id,
    name,
    version,
    baseUrl,
    allowedHosts,
    jpProxyPolicy,
    contentRating,
    languages,
    capabilities,
  };

  if (typeof raw.description === "string" && raw.description.trim().length > 0) {
    normalized.description = raw.description.trim();
  }
  if (typeof raw.homepage === "string" && raw.homepage.trim().length > 0) {
    normalized.homepage = raw.homepage.trim();
  }
  if (typeof raw.iconUrl === "string" && raw.iconUrl.trim().length > 0) {
    normalized.iconUrl = raw.iconUrl.trim();
  }

  return normalized;
}

async function fileExists(targetPath) {
  try {
    await fs.access(targetPath);
    return true;
  } catch {
    return false;
  }
}

async function readJsonFile(filePath, label) {
  const raw = await fs.readFile(filePath, "utf8");
  try {
    return JSON.parse(raw);
  } catch (error) {
    throw new Error(`Failed to parse ${label} (${filePath}): ${error.message}`);
  }
}

function canonicalJson(value) {
  return `${JSON.stringify(value, null, 2)}\n`;
}

/** Bundle a single extension entrypoint to a neutral ES2022 IIFE attaching globals. */
async function bundleExtension(entryPoint, sdkEntryPoint) {
  const result = await esbuild.build({
    entryPoints: [entryPoint],
    bundle: true,
    platform: "neutral",
    format: "iife",
    target: "es2022",
    globalName: "__phonarrExtension",
    write: false,
    charset: "utf8",
    mainFields: ["module", "main"],
    alias: {
      "@phonarr/sdk": sdkEntryPoint,
    },
    footer: {
      js: [
        "if (typeof __phonarrExtension !== 'undefined') {",
        "  if (typeof __phonarrExtension.browse === 'function') globalThis.browse = __phonarrExtension.browse;",
        "  if (typeof __phonarrExtension.search === 'function') globalThis.search = __phonarrExtension.search;",
        "  if (typeof __phonarrExtension.getWorkDetail === 'function') globalThis.getWorkDetail = __phonarrExtension.getWorkDetail;",
        "  if (typeof __phonarrExtension.getDownloadPlan === 'function') globalThis.getDownloadPlan = __phonarrExtension.getDownloadPlan;",
        "}",
      ].join("\n"),
    },
  });

  const outputFile = result.outputFiles[0];
  if (!outputFile) {
    throw new Error(`esbuild produced no output for ${entryPoint}.`);
  }
  return outputFile.text;
}

/** Create a deterministic `.px` ZIP buffer with sorted `Payload/*` entries. */
async function createPxArchive(payloadEntries) {
  const zip = new JSZip();
  const sortedNames = Object.keys(payloadEntries).sort((left, right) =>
    left.localeCompare(right, "en"),
  );

  for (const name of sortedNames) {
    zip.file(`Payload/${name}`, payloadEntries[name], {
      date: DETERMINISTIC_ZIP_DATE,
      createFolders: false,
      compression: "DEFLATE",
      compressionOptions: { level: 9 },
      unixPermissions: 0o100644,
    });
  }

  return zip.generateAsync({
    type: "nodebuffer",
    platform: "UNIX",
    compression: "DEFLATE",
    compressionOptions: { level: 9 },
  });
}

function sha256Hex(buffer) {
  return crypto.createHash("sha256").update(buffer).digest("hex");
}

function resolveDownloadUrl(id, downloadBaseUrl) {
  if (!downloadBaseUrl) {
    return `./${id}.px`;
  }
  return `${downloadBaseUrl.replace(/\/+$/, "")}/${id}.px`;
}

/** Discover, validate, bundle, and package all extensions into `dist/`. */
export async function buildAllExtensions(options = {}) {
  const rootDirectory = options.rootDirectory ?? DEFAULT_ROOT_DIRECTORY;
  const sourcesDirectory = path.join(rootDirectory, "sources");
  const distDirectory = options.distDirectory ?? path.join(rootDirectory, "dist");
  const sdkEntryPoint = path.join(rootDirectory, "sdk", "src", "index.ts");
  const repository = options.repository ?? process.env.PHONARR_EXTENSIONS_REPOSITORY ?? DEFAULT_REPOSITORY_URL;
  const downloadBaseUrl = options.downloadBaseUrl ?? process.env.PHONARR_EXTENSIONS_DOWNLOAD_BASE_URL ?? "";

  const entries = await fs.readdir(sourcesDirectory, { withFileTypes: true });
  const extensionIds = entries
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .filter((name) => name !== "_template" && !name.startsWith("."))
    .sort((left, right) => left.localeCompare(right, "en"));

  await fs.rm(distDirectory, { recursive: true, force: true });
  await fs.mkdir(distDirectory, { recursive: true });

  const indexExtensions = [];

  for (const extensionId of extensionIds) {
    const extensionDirectory = path.join(sourcesDirectory, extensionId);
    const sourceManifestPath = path.join(extensionDirectory, "source.json");
    const entryPointPath = path.join(extensionDirectory, "src", "index.ts");

    if (!(await fileExists(sourceManifestPath))) {
      throw new Error(`[${extensionId}] Missing required source.json.`);
    }
    if (!(await fileExists(entryPointPath))) {
      throw new Error(`[${extensionId}] Missing required src/index.ts.`);
    }

    const rawManifest = await readJsonFile(sourceManifestPath, "source.json");
    const manifest = validateSourceManifest(rawManifest, extensionId);
    const bundledCode = await bundleExtension(entryPointPath, sdkEntryPoint);

    const payloadEntries = {
      "source.json": canonicalJson(manifest),
      "main.js": bundledCode,
    };

    const settingsPath = path.join(extensionDirectory, "settings.json");
    if (await fileExists(settingsPath)) {
      const settings = await readJsonFile(settingsPath, "settings.json");
      payloadEntries["settings.json"] = canonicalJson(settings);
    }

    const filtersPath = path.join(extensionDirectory, "filters.json");
    if (await fileExists(filtersPath)) {
      const filters = await readJsonFile(filtersPath, "filters.json");
      payloadEntries["filters.json"] = canonicalJson(filters);
    }

    const archiveBuffer = await createPxArchive(payloadEntries);
    const outputArchivePath = path.join(distDirectory, `${manifest.id}.px`);
    await fs.writeFile(outputArchivePath, archiveBuffer);

    const digest = sha256Hex(archiveBuffer);
    indexExtensions.push({
      id: manifest.id,
      name: manifest.name,
      version: manifest.version,
      downloadUrl: resolveDownloadUrl(manifest.id, downloadBaseUrl),
      sha256: digest,
      allowedHosts: manifest.allowedHosts,
      jpProxyPolicy: manifest.jpProxyPolicy,
      contentRating: manifest.contentRating,
      languages: manifest.languages,
      capabilities: manifest.capabilities,
    });
  }

  const indexPayload = {
    schemaVersion: 1,
    repository,
    extensions: indexExtensions,
  };

  await fs.writeFile(path.join(distDirectory, "index.json"), canonicalJson(indexPayload), "utf8");
  return indexPayload;
}

const isDirectExecution =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isDirectExecution) {
  buildAllExtensions()
    .then((index) => {
      console.log(
        `Built ${index.extensions.length} Phonarr extension(s): ${index.extensions.map((ext) => `${ext.id}@${ext.version}`).join(", ")}`,
      );
    })
    .catch((error) => {
      console.error(error instanceof Error ? error.message : String(error));
      process.exitCode = 1;
    });
}
