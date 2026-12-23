import { afterEach, describe, expect, it, vi } from "vitest";

import type { PhonarrHost, PhonarrHostResponse } from "@phonarr/sdk";

import {
  browse,
  getDownloadPlan,
  getWorkDetail,
  search,
} from "../sources/asmr-200/src/index";

function jsonResponse(body: unknown, status = 200, url = "https://api.asmr-200.com"): PhonarrHostResponse {
  const serialized = JSON.stringify(body);
  return {
    status,
    ok: status >= 200 && status < 300,
    url,
    headers: { "content-type": "application/json" },
    text: () => serialized,
    json: <T = unknown>() => body as T,
  };
}

function installMockHost(
  fetchImpl: PhonarrHost["fetch"],
  settings: Record<string, unknown> = {},
): { fetchSpy: ReturnType<typeof vi.fn>; settingsSpy: ReturnType<typeof vi.fn> } {
  const fetchSpy = vi.fn(fetchImpl);
  const settingsSpy = vi.fn(() => settings);
  globalThis.phonarrHost = {
    fetch: fetchSpy,
    getSettings: settingsSpy,
  };
  return { fetchSpy, settingsSpy };
}

afterEach(() => {
  delete globalThis.phonarrHost;
  vi.restoreAllMocks();
});

describe("asmr-200 extension", () => {
  it("fails closed when phonarrHost is not injected", async () => {
    delete globalThis.phonarrHost;
    await expect(browse()).rejects.toThrow("phonarrHost bridge is not available");
  });

  it("browses /api/works using host settings defaults and maps FulfillmentCatalogItem", async () => {
    const { fetchSpy } = installMockHost(
      async (url) =>
        jsonResponse(
          {
            works: [
              {
                id: 123456,
                source_id: "RJ123456",
                title: "Rainy Cabin Soundscape",
                circle: { name: "Quiet Studio" },
                vas: [{ name: "Actor A" }, { name: "Actor B" }, { name: "Actor A" }],
                tags: [{ name: "Binaural" }, { name: "Rain" }],
                mainCoverUrl: "https://api.asmr-200.com/api/cover/123456.jpg?type=main",
                release: "2026-01-15",
                has_subtitle: true,
                duration: 3600,
                dl_count: 4200,
                rate_average_2dp: 4.85,
                review_count: 19,
                price: 1100,
              },
            ],
            pagination: {
              currentPage: 2,
              pageSize: 20,
              totalCount: 60,
            },
          },
          200,
          url,
        ),
      {
        defaultOrder: "dl_count",
        defaultSort: "asc",
        defaultSubtitle: "1",
      },
    );

    const page = await browse({ page: 2 });

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const requestedUrl = String(fetchSpy.mock.calls[0]?.[0]);
    expect(requestedUrl).toBe(
      "https://api.asmr-200.com/api/works?order=dl_count&sort=asc&page=2&subtitle=1",
    );

    expect(page).toEqual({
      page: 2,
      pageSize: 20,
      totalCount: 60,
      hasMore: true,
      items: [
        {
          providerId: "asmr-200",
          externalId: "RJ123456",
          canonicalUrl: "https://asmr-200.com/work/RJ123456",
          title: "Rainy Cabin Soundscape",
          subtitle: "Quiet Studio",
          creators: ["Quiet Studio", "Actor A", "Actor B"],
          tags: ["Binaural", "Rain"],
          language: "ja",
          contentRating: "adult",
          coverRef: "https://api.asmr-200.com/api/cover/123456.jpg?type=main",
          metrics: {
            numericId: 123456,
            hasSubtitle: true,
            durationSeconds: 3600,
            downloadCount: 4200,
            rateAverage: 4.85,
            reviewCount: 19,
            price: 1100,
          },
        },
      ],
    });
  });

  it("allows filter overrides and handles language filtering", async () => {
    const { fetchSpy } = installMockHost(async () =>
      jsonResponse({
        works: [
          { id: 1, title: "JA Work", language: "ja" },
          { id: 2, title: "EN Work", language: "en" },
        ],
        pagination: { currentPage: 1, pageSize: 20, totalCount: 2 },
      }),
    );

    const page = await browse({
      filters: {
        order: "rate_average_2dp",
        sort: "desc",
        subtitle: "all",
        language: "en",
      },
    });

    const requestedUrl = String(fetchSpy.mock.calls[0]?.[0]);
    expect(requestedUrl).toBe(
      "https://api.asmr-200.com/api/works?order=rate_average_2dp&sort=desc&page=1",
    );
    expect(page.items).toHaveLength(1);
    expect(page.items[0]?.title).toBe("EN Work");
  });

  it("encodes keyword searches to /api/search/{query}", async () => {
    const { fetchSpy } = installMockHost(async () =>
      jsonResponse({
        works: [{ id: 1000234, title: "Forest Whisper" }],
        pagination: { currentPage: 1, pageSize: 20, totalCount: 1 },
      }),
    );

    const page = await search("forest whisper");
    expect(String(fetchSpy.mock.calls[0]?.[0])).toBe(
      "https://api.asmr-200.com/api/search/forest%20whisper?order=release&sort=desc&page=1",
    );
    expect(page.items[0]?.externalId).toBe("RJ01000234");
    expect(page.items[0]?.coverRef).toBe("https://api.asmr-200.com/api/cover/1000234.jpg?type=main");
  });

  it("routes direct RJ codes and DLsite URLs directly to /api/work/{numericId}", async () => {
    const { fetchSpy } = installMockHost(async () =>
      jsonResponse({
        id: 234567,
        source_id: "RJ234567",
        title: "Direct Lookup Work",
        circle: "Studio Direct",
        release: "2026-02-01",
      }),
    );

    const page = await search("https://www.dlsite.com/maniax/work/=/product_id/RJ234567.html");
    expect(String(fetchSpy.mock.calls[0]?.[0])).toBe(
      "https://api.asmr-200.com/api/work/234567",
    );
    expect(page.totalCount).toBe(1);
    expect(page.hasMore).toBe(false);
    expect(page.items[0]?.externalId).toBe("RJ234567");
    expect(page.items[0]?.title).toBe("Direct Lookup Work");
  });

  it("maps getWorkDetail into FulfillmentCatalogDetail", async () => {
    installMockHost(async () =>
      jsonResponse({
        id: 555666,
        title: "Midnight Cafe",
        circle: { name: "Moonlight Circle" },
        vas: [{ name: "Voice One" }],
        tags: [{ name: "Relaxing" }],
        summary: "Cozy late-night ambience.",
        release: "2026-03-10",
        track_count: 8,
        sampleImages: [
          "https://api.asmr-200.com/sample/1.jpg",
          "javascript:alert(1)",
        ],
        audioPreviewUrl: "https://media.kiko-play-niptan.one/preview.mp3",
      }),
    );

    const detail = await getWorkDetail("rj555666");
    expect(detail.providerId).toBe("asmr-200");
    expect(detail.externalId).toBe("RJ555666");
    expect(detail.description).toBe("Cozy late-night ambience.");
    expect(detail.releaseDate).toBe("2026-03-10");
    expect(detail.unitCount).toBe(8);
    expect(detail.previewRefs).toEqual(["https://api.asmr-200.com/sample/1.jpg"]);
    expect(detail.audioPreviewRef).toBe("https://media.kiko-play-niptan.one/preview.mp3");
  });

  it("flattens nested tracks into a safe FileTreeDownloadPlan for ArchiveClassifier pruning", async () => {
    const { fetchSpy } = installMockHost(async () =>
      jsonResponse([
        {
          type: "folder",
          title: "WAV",
          children: [
            {
              type: "audio",
              title: "01 Opening.wav",
              mediaDownloadUrl: "https://cdn.kiko-play-niptan.one/work/wav/01.wav",
              size: 48_000_000,
            },
            {
              type: "folder",
              title: "../Bonus:Extra?",
              children: [
                {
                  type: "audio",
                  title: "02 Bonus.wav",
                  mediaStreamUrl: "https://cdn.kiko-play-niptan.one/work/wav/02.wav",
                },
                {
                  type: "audio",
                  title: "02 Bonus.wav",
                  download_url: "https://cdn.kiko-play-niptan.one/work/wav/02-dup.wav",
                  size: 12_000_000,
                },
              ],
            },
          ],
        },
        {
          type: "folder",
          title: "MP3",
          children: [
            {
              type: "audio",
              title: "01 Opening.mp3",
              mediaDownloadUrl: "https://cdn.kiko-play-niptan.one/work/mp3/01.mp3",
              size: 5_000_000,
            },
            {
              type: "other",
              title: "Unsafe Link",
              mediaDownloadUrl: "javascript:alert(1)",
            },
          ],
        },
        {
          type: "text",
          title: "readme.txt",
          url: "https://cdn.kiko-play-niptan.one/work/readme.txt",
          size: 512,
        },
      ]),
    );

    const plan = await getDownloadPlan("RJ123456");
    expect(String(fetchSpy.mock.calls[0]?.[0])).toBe(
      "https://api.asmr-200.com/api/tracks/123456?v=2",
    );
    expect(plan).toEqual({
      kind: "file_tree",
      files: [
        {
          relativePath: "WAV/01 Opening.wav",
          url: "https://cdn.kiko-play-niptan.one/work/wav/01.wav",
          headers: {},
          sizeBytes: 48_000_000,
        },
        {
          relativePath: "WAV/__Bonus_Extra_/02 Bonus.wav",
          url: "https://cdn.kiko-play-niptan.one/work/wav/02.wav",
          headers: {},
        },
        {
          relativePath: "WAV/__Bonus_Extra_/02 Bonus (2).wav",
          url: "https://cdn.kiko-play-niptan.one/work/wav/02-dup.wav",
          headers: {},
          sizeBytes: 12_000_000,
        },
        {
          relativePath: "MP3/01 Opening.mp3",
          url: "https://cdn.kiko-play-niptan.one/work/mp3/01.mp3",
          headers: {},
          sizeBytes: 5_000_000,
        },
        {
          relativePath: "readme.txt",
          url: "https://cdn.kiko-play-niptan.one/work/readme.txt",
          headers: {},
          sizeBytes: 512,
        },
      ],
    });
  });

  it("throws descriptive errors on HTTP 403/500 responses and invalid IDs", async () => {
    installMockHost(async () => jsonResponse({ error: "Forbidden" }, 403));
    await expect(getWorkDetail("RJ123456")).rejects.toThrow("HTTP 403");
    await expect(getDownloadPlan("not-an-rj")).rejects.toThrow("Invalid RJ code");
  });
});
