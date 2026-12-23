import {
  deduplicateRelativePath,
  requirePhonarrHost,
  sanitizePathSegment,
  validateHttpUrl,
  type BrowseOptions,
  type CatalogPage,
  type DownloadTreeFile,
  type FileTreeDownloadPlan,
  type FilterValue,
  type FulfillmentCatalogDetail,
  type FulfillmentCatalogItem,
  type SearchOptions,
} from "@phonarr/sdk";

const PROVIDER_ID = "asmr-200";
const BASE_URL = "https://api.asmr-200.com";
const SITE_URL = "https://asmr-200.com";

const MAX_TRACK_DEPTH = 16;
const MAX_TRACK_COUNT = 2000;

const ALLOWED_ORDERS = new Set([
  "release",
  "dl_count",
  "rate_average_2dp",
  "review_count",
  "random",
  "create_date",
  "price",
  "id",
]);

const RJ_CODE_REGEX = /\b(RJ\d{6,8})\b/i;

interface AsmrNamedEntity {
  name?: unknown;
}

interface AsmrWorkPayload {
  id?: unknown;
  source_id?: unknown;
  rj_code?: unknown;
  workno?: unknown;
  title?: unknown;
  name?: unknown;
  circle?: unknown;
  vas?: unknown;
  voice_actors?: unknown;
  tags?: unknown;
  mainCoverUrl?: unknown;
  thumbnailCoverUrl?: unknown;
  cover_url?: unknown;
  samCoverUrl?: unknown;
  cover?: unknown;
  release?: unknown;
  release_date?: unknown;
  has_subtitle?: unknown;
  duration?: unknown;
  dl_count?: unknown;
  rate_average_2dp?: unknown;
  review_count?: unknown;
  price?: unknown;
  language?: unknown;
  lang?: unknown;
  summary?: unknown;
  description?: unknown;
  intro?: unknown;
  sampleImages?: unknown;
  preview_urls?: unknown;
  audioPreviewUrl?: unknown;
  track_count?: unknown;
}

interface AsmrSearchPayload {
  works?: unknown;
  pagination?: {
    currentPage?: unknown;
    pageSize?: unknown;
    totalCount?: unknown;
  };
}

interface AsmrTrackNode {
  type?: unknown;
  title?: unknown;
  children?: unknown;
  mediaDownloadUrl?: unknown;
  mediaStreamUrl?: unknown;
  download_url?: unknown;
  url?: unknown;
  size?: unknown;
}

interface NormalizedSettings {
  defaultOrder: string;
  defaultSort: "asc" | "desc";
  defaultSubtitle: 0 | 1 | undefined;
  defaultLanguage: string | undefined;
}

function parseRjCode(raw: string): string | undefined {
  const match = RJ_CODE_REGEX.exec(raw.trim());
  return match?.[1]?.toUpperCase();
}

function numericIdToRj(numericId: number): string {
  const digits = String(numericId);
  return numericId >= 1_000_000
    ? `RJ${digits.padStart(8, "0")}`
    : `RJ${digits.padStart(6, "0")}`;
}

function parseNumericId(externalId: string): { numericId: number; rjCode: string } {
  const trimmed = externalId.trim();
  const rjCode = parseRjCode(trimmed);
  if (rjCode) {
    return {
      numericId: Number.parseInt(rjCode.slice(2), 10),
      rjCode,
    };
  }
  if (/^\d+$/.test(trimmed)) {
    const numericId = Number.parseInt(trimmed, 10);
    if (Number.isSafeInteger(numericId) && numericId > 0) {
      return {
        numericId,
        rjCode: numericIdToRj(numericId),
      };
    }
  }
  throw new Error(`Invalid RJ code or numeric work ID: "${externalId}".`);
}

function extractString(value: unknown): string | undefined {
  if (typeof value !== "string") {
    return undefined;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function extractFiniteNumber(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }
  return undefined;
}

function extractCircleName(payload: AsmrWorkPayload): string | undefined {
  const circle = payload.circle;
  if (circle && typeof circle === "object" && !Array.isArray(circle)) {
    const circleName = extractString((circle as AsmrNamedEntity).name);
    if (circleName) {
      return circleName;
    }
  }
  const circleText = extractString(circle);
  if (circleText) {
    return circleText;
  }
  return extractString(payload.name);
}

function extractNamedList(raw: unknown): string[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of raw) {
    const candidate =
      item && typeof item === "object" && !Array.isArray(item)
        ? extractString((item as AsmrNamedEntity).name)
        : extractString(item);
    if (candidate && !seen.has(candidate)) {
      seen.add(candidate);
      result.push(candidate);
    }
  }
  return result;
}

function extractCreators(payload: AsmrWorkPayload): string[] {
  const seen = new Set<string>();
  const creators: string[] = [];
  const circle = extractCircleName(payload);
  if (circle) {
    seen.add(circle);
    creators.push(circle);
  }
  for (const voiceActor of extractNamedList(payload.vas ?? payload.voice_actors)) {
    if (!seen.has(voiceActor)) {
      seen.add(voiceActor);
      creators.push(voiceActor);
    }
  }
  return creators;
}

function normalizeSubtitleFilter(raw: unknown): 0 | 1 | undefined {
  if (raw === 1 || raw === "1" || raw === true) {
    return 1;
  }
  if (raw === 0 || raw === "0" || raw === false) {
    return 0;
  }
  return undefined;
}

function normalizeOrder(raw: unknown, fallback: string): string {
  const candidate = extractString(raw);
  if (candidate && ALLOWED_ORDERS.has(candidate)) {
    return candidate;
  }
  return ALLOWED_ORDERS.has(fallback) ? fallback : "release";
}

function normalizeSort(raw: unknown, fallback: "asc" | "desc"): "asc" | "desc" {
  const candidate = extractString(raw)?.toLowerCase();
  if (candidate === "asc" || candidate === "desc") {
    return candidate;
  }
  return fallback;
}

function normalizeLanguage(raw: unknown): string | undefined {
  const candidate = extractString(raw)?.toLowerCase();
  if (!candidate || candidate === "all" || candidate === "auto") {
    return undefined;
  }
  return candidate;
}

function filterString(filters: Record<string, FilterValue> | undefined, key: string): unknown {
  return filters ? filters[key] : undefined;
}

async function readSettings(): Promise<NormalizedSettings> {
  const host = requirePhonarrHost();
  const rawSettings = await host.getSettings();
  const settings =
    rawSettings && typeof rawSettings === "object" && !Array.isArray(rawSettings)
      ? rawSettings
      : {};

  return {
    defaultOrder: normalizeOrder(settings.defaultOrder, "release"),
    defaultSort: normalizeSort(settings.defaultSort, "desc"),
    defaultSubtitle: normalizeSubtitleFilter(settings.defaultSubtitle),
    defaultLanguage: normalizeLanguage(settings.defaultLanguage),
  };
}

function buildUrl(pathname: string, params: Record<string, string | number | undefined>): string {
  const queryParts: string[] = [];
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined) {
      queryParts.push(`${encodeURIComponent(key)}=${encodeURIComponent(String(value))}`);
    }
  }
  const queryString = queryParts.length > 0 ? `?${queryParts.join("&")}` : "";
  return `${BASE_URL}${pathname}${queryString}`;
}

async function fetchJson<T>(url: string): Promise<T> {
  const host = requirePhonarrHost();
  const response = await host.fetch(url, {
    method: "GET",
    headers: { Accept: "application/json" },
  });
  if (!response.ok || response.status >= 400) {
    throw new Error(`asmr-200 request failed with HTTP ${response.status} for ${url}`);
  }
  return (await response.json()) as T;
}

function resolveWorkIds(payload: AsmrWorkPayload): { numericId: number; rjCode: string } {
  const rawId = extractFiniteNumber(payload.id);
  const rawRj =
    extractString(payload.source_id) ??
    extractString(payload.rj_code) ??
    extractString(payload.workno);
  if (rawRj) {
    const parsedRj = parseRjCode(rawRj);
    if (parsedRj) {
      return {
        numericId: rawId !== undefined ? Math.trunc(rawId) : Number.parseInt(parsedRj.slice(2), 10),
        rjCode: parsedRj,
      };
    }
  }
  if (rawId !== undefined && rawId > 0) {
    const numericId = Math.trunc(rawId);
    return {
      numericId,
      rjCode: numericIdToRj(numericId),
    };
  }
  throw new Error("asmr-200 work payload is missing a valid numeric ID or RJ code.");
}

function mapWorkItem(payload: AsmrWorkPayload): FulfillmentCatalogItem {
  const { numericId, rjCode } = resolveWorkIds(payload);
  const title = extractString(payload.title) ?? rjCode;
  const circle = extractCircleName(payload);
  const coverRef =
    validateHttpUrl(payload.mainCoverUrl) ??
    validateHttpUrl(payload.thumbnailCoverUrl) ??
    validateHttpUrl(payload.cover_url) ??
    validateHttpUrl(payload.samCoverUrl) ??
    validateHttpUrl(payload.cover) ??
    `${BASE_URL}/api/cover/${numericId}.jpg?type=main`;

  const metrics: Record<string, unknown> = {
    numericId,
    hasSubtitle: Boolean(payload.has_subtitle),
  };
  const duration = extractFiniteNumber(payload.duration);
  if (duration !== undefined) {
    metrics.durationSeconds = Math.trunc(duration);
  }
  const downloadCount = extractFiniteNumber(payload.dl_count);
  if (downloadCount !== undefined) {
    metrics.downloadCount = Math.trunc(downloadCount);
  }
  const rateAverage = extractFiniteNumber(payload.rate_average_2dp);
  if (rateAverage !== undefined) {
    metrics.rateAverage = rateAverage;
  }
  const reviewCount = extractFiniteNumber(payload.review_count);
  if (reviewCount !== undefined) {
    metrics.reviewCount = Math.trunc(reviewCount);
  }
  const price = extractFiniteNumber(payload.price);
  if (price !== undefined) {
    metrics.price = Math.trunc(price);
  }

  const language =
    extractString(payload.language)?.toLowerCase() ??
    extractString(payload.lang)?.toLowerCase() ??
    "ja";

  const item: FulfillmentCatalogItem = {
    providerId: PROVIDER_ID,
    externalId: rjCode,
    canonicalUrl: `${SITE_URL}/work/${rjCode}`,
    title,
    creators: extractCreators(payload),
    tags: extractNamedList(payload.tags),
    language,
    contentRating: "adult",
    coverRef,
    metrics,
  };
  if (circle) {
    item.subtitle = circle;
  }
  return item;
}

function mapWorkDetail(payload: AsmrWorkPayload): FulfillmentCatalogDetail {
  const base = mapWorkItem(payload);
  const description =
    extractString(payload.summary) ??
    extractString(payload.description) ??
    extractString(payload.intro);
  const releaseDate =
    extractString(payload.release) ?? extractString(payload.release_date);

  const previewRefs: string[] = [];
  const rawPreviews = payload.sampleImages ?? payload.preview_urls;
  if (Array.isArray(rawPreviews)) {
    for (const candidate of rawPreviews) {
      const validated = validateHttpUrl(candidate);
      if (validated) {
        previewRefs.push(validated);
      }
    }
  }

  const audioPreviewRef = validateHttpUrl(payload.audioPreviewUrl);
  const unitCount = extractFiniteNumber(payload.track_count);

  const detail: FulfillmentCatalogDetail = {
    ...base,
    previewRefs,
  };
  if (description) {
    detail.description = description;
  }
  if (audioPreviewRef) {
    detail.audioPreviewRef = audioPreviewRef;
  }
  if (unitCount !== undefined) {
    detail.unitCount = Math.trunc(unitCount);
  }
  if (releaseDate) {
    detail.releaseDate = releaseDate;
  }
  return detail;
}

function resolvePageNumber(rawPage: number | undefined): number {
  if (typeof rawPage === "number" && Number.isFinite(rawPage) && rawPage >= 1) {
    return Math.trunc(rawPage);
  }
  return 1;
}

function buildQueryParams(
  options: BrowseOptions | SearchOptions | undefined,
  settings: NormalizedSettings,
): { page: number; order: string; sort: "asc" | "desc"; subtitle: 0 | 1 | undefined; language: string | undefined } {
  const page = resolvePageNumber(options?.page);
  const order = normalizeOrder(
    options?.order ?? filterString(options?.filters, "order"),
    settings.defaultOrder,
  );
  const sort = normalizeSort(
    options?.sort ?? filterString(options?.filters, "sort"),
    settings.defaultSort,
  );
  const rawSubtitle = filterString(options?.filters, "subtitle");
  const subtitle =
    rawSubtitle === "all"
      ? undefined
      : (normalizeSubtitleFilter(rawSubtitle) ?? settings.defaultSubtitle);
  const rawLanguage = filterString(options?.filters, "language");
  const language =
    rawLanguage === "all"
      ? undefined
      : (normalizeLanguage(rawLanguage) ?? settings.defaultLanguage);

  return { page, order, sort, subtitle, language };
}

function mapCatalogPage(
  payload: AsmrSearchPayload | AsmrWorkPayload[],
  requestedPage: number,
  languageFilter: string | undefined,
): CatalogPage {
  const rawWorks = Array.isArray(payload)
    ? payload
    : Array.isArray(payload.works)
      ? payload.works
      : [];
  const pagination = !Array.isArray(payload) && payload.pagination ? payload.pagination : {};

  let items = rawWorks
    .filter((entry): entry is AsmrWorkPayload => Boolean(entry && typeof entry === "object"))
    .map((entry) => mapWorkItem(entry));

  if (languageFilter) {
    items = items.filter((item) => item.language?.toLowerCase() === languageFilter);
  }

  const page = Math.trunc(extractFiniteNumber(pagination.currentPage) ?? requestedPage);
  const pageSize = Math.trunc(
    extractFiniteNumber(pagination.pageSize) ?? Math.max(items.length, 20),
  );
  const totalCount = Math.trunc(extractFiniteNumber(pagination.totalCount) ?? items.length);

  return {
    page,
    pageSize,
    totalCount,
    hasMore: page * pageSize < totalCount,
    items,
  };
}

function flattenTrackNodes(
  nodes: unknown[],
  prefix: readonly string[],
  collected: DownloadTreeFile[],
  seenPaths: Set<string>,
): void {
  if (prefix.length >= MAX_TRACK_DEPTH || collected.length >= MAX_TRACK_COUNT) {
    return;
  }

  for (const rawNode of nodes) {
    if (collected.length >= MAX_TRACK_COUNT) {
      break;
    }
    if (!rawNode || typeof rawNode !== "object" || Array.isArray(rawNode)) {
      continue;
    }

    const node = rawNode as AsmrTrackNode;
    const nodeType = extractString(node.type)?.toLowerCase() ?? "";
    const title = extractString(node.title) ?? "item";
    const safeSegment = sanitizePathSegment(title);

    if (nodeType === "folder" || Array.isArray(node.children)) {
      const children = Array.isArray(node.children) ? node.children : [];
      flattenTrackNodes(children, [...prefix, safeSegment], collected, seenPaths);
      continue;
    }

    const downloadUrl =
      validateHttpUrl(node.mediaDownloadUrl) ??
      validateHttpUrl(node.mediaStreamUrl) ??
      validateHttpUrl(node.download_url) ??
      validateHttpUrl(node.url);

    if (!downloadUrl) {
      continue;
    }

    const rawPath = [...prefix, safeSegment].join("/");
    const relativePath = deduplicateRelativePath(rawPath, seenPaths);
    const sizeValue = extractFiniteNumber(node.size);

    const fileEntry: DownloadTreeFile = {
      relativePath,
      url: downloadUrl,
      headers: {},
    };
    if (sizeValue !== undefined && sizeValue >= 0) {
      fileEntry.sizeBytes = Math.trunc(sizeValue);
    }

    collected.push(fileEntry);
  }
}

/** Browse the asmr-200 catalog using `/api/works`. */
export async function browse(options?: BrowseOptions): Promise<CatalogPage> {
  const settings = await readSettings();
  const { page, order, sort, subtitle, language } = buildQueryParams(options, settings);
  const url = buildUrl("/api/works", { order, sort, page, subtitle });
  const payload = await fetchJson<AsmrSearchPayload | AsmrWorkPayload[]>(url);
  return mapCatalogPage(payload, page, language);
}

/** Search asmr-200 by keyword, circle, voice actor, tag, or direct RJ code/URL. */
export async function search(query: string, options?: SearchOptions): Promise<CatalogPage> {
  const cleaned = query.trim();
  if (!cleaned) {
    return browse(options);
  }

  const rjCode = parseRjCode(cleaned);
  const isDirectRj =
    rjCode !== undefined &&
    (cleaned.length <= rjCode.length + 2 || cleaned.toLowerCase().includes("dlsite.com"));

  if (isDirectRj && rjCode) {
    const detail = await getWorkDetail(rjCode);
    const summary: FulfillmentCatalogItem = {
      providerId: detail.providerId,
      externalId: detail.externalId,
      title: detail.title,
      creators: detail.creators,
      tags: detail.tags,
      contentRating: detail.contentRating,
      metrics: detail.metrics,
    };
    if (detail.canonicalUrl) summary.canonicalUrl = detail.canonicalUrl;
    if (detail.subtitle) summary.subtitle = detail.subtitle;
    if (detail.language) summary.language = detail.language;
    if (detail.coverRef) summary.coverRef = detail.coverRef;

    return {
      page: 1,
      pageSize: 1,
      totalCount: 1,
      hasMore: false,
      items: [summary],
    };
  }

  const settings = await readSettings();
  const { page, order, sort, subtitle, language } = buildQueryParams(options, settings);
  const url = buildUrl(`/api/search/${encodeURIComponent(cleaned)}`, {
    order,
    sort,
    page,
    subtitle,
  });
  const payload = await fetchJson<AsmrSearchPayload | AsmrWorkPayload[]>(url);
  return mapCatalogPage(payload, page, language);
}

/** Fetch full work metadata from `/api/work/{numericId}`. */
export async function getWorkDetail(externalId: string): Promise<FulfillmentCatalogDetail> {
  const { numericId, rjCode } = parseNumericId(externalId);
  const url = buildUrl(`/api/work/${numericId}`, {});
  const payload = await fetchJson<AsmrWorkPayload>(url);
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    throw new Error(`Unexpected work detail response for ${rjCode}.`);
  }
  return mapWorkDetail(payload);
}

/**
 * Fetch the nested tracks tree from `/api/tracks/{numericId}?v=2` and flatten
 * it into a `FileTreeDownloadPlan` so Phonarr's `ArchiveClassifier` can prune
 * redundant lossy folders before downloading.
 */
export async function getDownloadPlan(externalId: string): Promise<FileTreeDownloadPlan> {
  const { numericId, rjCode } = parseNumericId(externalId);
  const url = buildUrl(`/api/tracks/${numericId}`, { v: 2 });
  const payload = await fetchJson<unknown>(url);
  if (!Array.isArray(payload)) {
    throw new Error(`Unexpected tracks response for ${rjCode}: expected an array.`);
  }

  const files: DownloadTreeFile[] = [];
  const seenPaths = new Set<string>();
  flattenTrackNodes(payload, [], files, seenPaths);

  return {
    kind: "file_tree",
    files,
  };
}
