/**
 * Shared TypeScript contracts for Phonarr's Aidoku-modeled `.px` extensions.
 *
 * Mirrors `uniseerr_foundation`'s `FulfillmentCatalogItem`,
 * `FulfillmentCatalogDetail`, `DownloadPlan`, and `JpProxyPolicy` models.
 */

/** Outbound Japanese proxy routing policy enforced by the Phonarr host/runner. */
export type JpProxyPolicy = "never" | "fallback_403_451" | "always";

/** Content rating classification for an extension and its catalog items. */
export type ContentRating = "safe" | "suggestive" | "adult";

/** Capabilities advertised by an extension manifest. */
export type ExtensionCapability = "browse" | "search" | "detail" | "download_plan";

/** Manifest stored at `sources/<id>/source.json` and `Payload/source.json`. */
export interface SourceManifest {
  id: string;
  name: string;
  version: string;
  baseUrl: string;
  allowedHosts: string[];
  jpProxyPolicy: JpProxyPolicy;
  contentRating: ContentRating;
  languages: string[];
  capabilities: ExtensionCapability[];
  description?: string;
  homepage?: string;
  iconUrl?: string;
}

/** Option entry shared by select settings and filters. */
export interface SelectOption {
  value: string;
  label: string;
}

/** Single extension setting definition in `settings.json`. */
export interface SettingDefinition {
  key: string;
  title: string;
  description?: string;
  type: "select" | "toggle" | "text";
  default: string | boolean;
  options?: SelectOption[];
}

/** Schema stored at `sources/<id>/settings.json` and `Payload/settings.json`. */
export interface SettingsSchema {
  settings: SettingDefinition[];
}

/** Single catalog filter definition in `filters.json`. */
export interface FilterDefinition {
  key: string;
  title: string;
  type: "select" | "toggle" | "text";
  default?: string | boolean;
  options?: SelectOption[];
}

/** Schema stored at `sources/<id>/filters.json` and `Payload/filters.json`. */
export interface FiltersSchema {
  filters: FilterDefinition[];
}

/**
 * Summary catalog item returned by `browse` and `search`.
 * Mirrors `uniseerr_foundation` `FulfillmentCatalogItem`.
 */
export interface FulfillmentCatalogItem {
  providerId: string;
  externalId: string;
  canonicalUrl?: string;
  title: string;
  subtitle?: string;
  creators: string[];
  tags: string[];
  language?: string;
  contentRating: ContentRating;
  coverRef?: string;
  metrics: Record<string, unknown>;
}

/**
 * Full catalog detail returned by `getWorkDetail`.
 * Mirrors `uniseerr_foundation` `FulfillmentCatalogDetail`.
 */
export interface FulfillmentCatalogDetail extends FulfillmentCatalogItem {
  description?: string;
  previewRefs: string[];
  audioPreviewRef?: string;
  unitCount?: number;
  releaseDate?: string;
}

/** Single archive volume entry in an {@link ArchiveDownloadPlan}. */
export interface DownloadVolume {
  url: string;
  filename: string;
  headers: Record<string, string>;
  sizeBytes?: number;
}

/** Download plan consisting of one or more archive volumes. */
export interface ArchiveDownloadPlan {
  kind: "archive";
  volumes: DownloadVolume[];
}

/** Single file entry in a {@link FileTreeDownloadPlan}. */
export interface DownloadTreeFile {
  relativePath: string;
  url: string;
  headers: Record<string, string>;
  sizeBytes?: number;
}

/**
 * Download plan consisting of an explicit flat relative file tree.
 * Enables `phonarr_core`'s `ArchiveClassifier` to prune redundant lossy
 * folders before downloading any media bytes.
 */
export interface FileTreeDownloadPlan {
  kind: "file_tree";
  files: DownloadTreeFile[];
}

/** Discriminated download plan emitted by `getDownloadPlan`. */
export type DownloadPlan = ArchiveDownloadPlan | FileTreeDownloadPlan;

/** Paginated result returned by `browse` and `search`. */
export interface CatalogPage {
  page: number;
  pageSize: number;
  totalCount: number;
  hasMore: boolean;
  items: FulfillmentCatalogItem[];
}

/** Filter value types passed in browse/search options. */
export type FilterValue = string | number | boolean | string[];

/** Options passed to `browse`. */
export interface BrowseOptions {
  page?: number;
  sort?: string;
  order?: string;
  filters?: Record<string, FilterValue>;
}

/** Options passed to `search`. */
export interface SearchOptions {
  page?: number;
  sort?: string;
  order?: string;
  filters?: Record<string, FilterValue>;
}

/** Request options accepted by `globalThis.phonarrHost.fetch`. */
export interface PhonarrHostFetchInit {
  method?: "GET" | "POST" | "HEAD";
  headers?: Record<string, string>;
  body?: string;
}

/** Response returned by `globalThis.phonarrHost.fetch`. */
export interface PhonarrHostResponse {
  status: number;
  ok: boolean;
  url: string;
  headers: Record<string, string>;
  text(): Promise<string> | string;
  json<T = unknown>(): Promise<T> | T;
}

/** Host bridge injected into the extension JS runtime by Phonarr. */
export interface PhonarrHost {
  fetch(url: string, init?: PhonarrHostFetchInit): Promise<PhonarrHostResponse>;
  getSettings(): Record<string, unknown> | Promise<Record<string, unknown>>;
}

/** Entrypoint contract attached to `globalThis` by each bundled `Payload/main.js`. */
export interface PhonarrExtension {
  browse(options?: BrowseOptions): Promise<CatalogPage>;
  search(query: string, options?: SearchOptions): Promise<CatalogPage>;
  getWorkDetail(externalId: string): Promise<FulfillmentCatalogDetail>;
  getDownloadPlan(externalId: string): Promise<DownloadPlan>;
}

/** Single extension entry emitted in `dist/index.json`. */
export interface ExtensionIndexEntry {
  id: string;
  name: string;
  version: string;
  downloadUrl: string;
  sha256: string;
  allowedHosts: string[];
  jpProxyPolicy: JpProxyPolicy;
  contentRating: ContentRating;
  languages: string[];
  capabilities: ExtensionCapability[];
}

/** Repository index manifest emitted at `dist/index.json`. */
export interface ExtensionIndex {
  schemaVersion: 1;
  repository: string;
  extensions: ExtensionIndexEntry[];
}

declare global {
  // eslint-disable-next-line no-var
  var phonarrHost: PhonarrHost | undefined;
}
