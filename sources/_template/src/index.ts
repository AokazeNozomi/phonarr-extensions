import {
  requirePhonarrHost,
  type BrowseOptions,
  type CatalogPage,
  type DownloadPlan,
  type FulfillmentCatalogDetail,
  type SearchOptions,
} from "@phonarr/sdk";

const PROVIDER_ID = "example-source";
const BASE_URL = "https://api.example.com";

/** Browse catalog items. Replace with your upstream endpoint mapping. */
export async function browse(options?: BrowseOptions): Promise<CatalogPage> {
  const host = requirePhonarrHost();
  const page = options?.page && options.page >= 1 ? Math.trunc(options.page) : 1;
  const response = await host.fetch(`${BASE_URL}/v1/works?page=${page}`, {
    method: "GET",
    headers: { Accept: "application/json" },
  });
  if (!response.ok) {
    throw new Error(`${PROVIDER_ID} browse failed with HTTP ${response.status}.`);
  }

  return {
    page,
    pageSize: 20,
    totalCount: 0,
    hasMore: false,
    items: [],
  };
}

/** Search catalog items by query string. */
export async function search(query: string, options?: SearchOptions): Promise<CatalogPage> {
  if (!query.trim()) {
    return browse(options);
  }
  const host = requirePhonarrHost();
  const page = options?.page && options.page >= 1 ? Math.trunc(options.page) : 1;
  const url = `${BASE_URL}/v1/search?q=${encodeURIComponent(query.trim())}&page=${page}`;
  const response = await host.fetch(url, {
    method: "GET",
    headers: { Accept: "application/json" },
  });
  if (!response.ok) {
    throw new Error(`${PROVIDER_ID} search failed with HTTP ${response.status}.`);
  }

  return {
    page,
    pageSize: 20,
    totalCount: 0,
    hasMore: false,
    items: [],
  };
}

/** Fetch full detail metadata for a single work. */
export async function getWorkDetail(externalId: string): Promise<FulfillmentCatalogDetail> {
  const host = requirePhonarrHost();
  const response = await host.fetch(`${BASE_URL}/v1/works/${encodeURIComponent(externalId)}`, {
    method: "GET",
    headers: { Accept: "application/json" },
  });
  if (!response.ok) {
    throw new Error(`${PROVIDER_ID} detail failed with HTTP ${response.status}.`);
  }

  return {
    providerId: PROVIDER_ID,
    externalId,
    title: externalId,
    creators: [],
    tags: [],
    contentRating: "safe",
    metrics: {},
    previewRefs: [],
  };
}

/**
 * Return either a `file_tree` plan (preferred when the upstream exposes
 * individual files so Phonarr can prune lossy duplicates before downloading)
 * or an `archive` plan.
 */
export async function getDownloadPlan(externalId: string): Promise<DownloadPlan> {
  const host = requirePhonarrHost();
  const response = await host.fetch(
    `${BASE_URL}/v1/works/${encodeURIComponent(externalId)}/files`,
    {
      method: "GET",
      headers: { Accept: "application/json" },
    },
  );
  if (!response.ok) {
    throw new Error(`${PROVIDER_ID} download plan failed with HTTP ${response.status}.`);
  }

  return {
    kind: "file_tree",
    files: [],
  };
}
