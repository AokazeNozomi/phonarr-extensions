export type {
  ArchiveDownloadPlan,
  BrowseOptions,
  CatalogPage,
  ContentRating,
  DownloadPlan,
  DownloadTreeFile,
  DownloadVolume,
  ExtensionCapability,
  ExtensionIndex,
  ExtensionIndexEntry,
  FileTreeDownloadPlan,
  FilterDefinition,
  FiltersSchema,
  FilterValue,
  FulfillmentCatalogDetail,
  FulfillmentCatalogItem,
  JpProxyPolicy,
  PhonarrExtension,
  PhonarrHost,
  PhonarrHostFetchInit,
  PhonarrHostResponse,
  SearchOptions,
  SelectOption,
  SettingDefinition,
  SettingsSchema,
  SourceManifest,
} from "./types";

import type { PhonarrHost } from "./types";

/** Retrieve the host bridge or fail closed if it has not been injected. */
export function requirePhonarrHost(): PhonarrHost {
  const host = globalThis.phonarrHost;
  if (!host || typeof host.fetch !== "function" || typeof host.getSettings !== "function") {
    throw new Error("phonarrHost bridge is not available in the extension runtime.");
  }
  return host;
}

/** Validate that a candidate URL uses an explicit `http:` or `https:` scheme. */
export function validateHttpUrl(raw: unknown): string | undefined {
  if (typeof raw !== "string") {
    return undefined;
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    return undefined;
  }
  const lower = trimmed.toLowerCase();
  if (!lower.startsWith("https://") && !lower.startsWith("http://")) {
    return undefined;
  }
  if (/\s/.test(trimmed)) {
    return undefined;
  }
  return trimmed;
}

/**
 * Sanitize a single relative path segment so extension-emitted file trees
 * remain safe across POSIX and Windows hosts (no traversal, separators, or
 * reserved control characters).
 */
export function sanitizePathSegment(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed || trimmed === "." || trimmed === "..") {
    return "item";
  }

  let sanitized = "";
  for (let index = 0; index < trimmed.length; index += 1) {
    const code = trimmed.charCodeAt(index);
    const char = trimmed[index] ?? "";
    if (code < 0x20 || code === 0x7f || '<>:"/\\|?*'.includes(char)) {
      sanitized += "_";
    } else {
      sanitized += char;
    }
  }

  sanitized = sanitized
    .replace(/\.{2,}/g, "_")
    .replace(/[. ]+$/g, "")
    .trim();

  if (!sanitized || sanitized === "." || sanitized === "..") {
    return "item";
  }
  return sanitized;
}

/**
 * Ensure relative paths inside a `FileTreeDownloadPlan` never collide when two
 * sibling entries normalize to the same filename.
 */
export function deduplicateRelativePath(relativePath: string, seen: Set<string>): string {
  const key = relativePath.toLowerCase();
  if (!seen.has(key)) {
    seen.add(key);
    return relativePath;
  }

  const slashIndex = relativePath.lastIndexOf("/");
  const directory = slashIndex >= 0 ? relativePath.slice(0, slashIndex + 1) : "";
  const filename = slashIndex >= 0 ? relativePath.slice(slashIndex + 1) : relativePath;
  const dotIndex = filename.lastIndexOf(".");
  const stem = dotIndex > 0 ? filename.slice(0, dotIndex) : filename;
  const extension = dotIndex > 0 ? filename.slice(dotIndex) : "";

  let counter = 2;
  while (counter < 10_000) {
    const candidate = `${directory}${stem} (${counter})${extension}`;
    const candidateKey = candidate.toLowerCase();
    if (!seen.has(candidateKey)) {
      seen.add(candidateKey);
      return candidate;
    }
    counter += 1;
  }
  throw new Error(`Unable to deduplicate relative path: ${relativePath}`);
}
