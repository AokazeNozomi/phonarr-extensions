# phonarr-extensions

> **Beta:** Extension manifests, `.px` archive layout, and the `phonarrHost` runtime contract are in active development and may evolve before `1.0`.

Aidoku-modeled JavaScript extension repository and deterministic `.px` packager for **Phonarr**.

## Repository Layout

```text
sdk/src/                  Shared TypeScript contracts (`@phonarr/sdk`) and pure helpers
scripts/build-extensions.mjs
                          Manifest validator, esbuild bundler, deterministic `.px` packager
sources/_template/        Starter template for new ASMR / voicework / audiobook extensions
sources/asmr-200/         First extension targeting api.asmr-200.com (Kikoeru API)
tests/                    Vitest unit tests for extensions and the `.px` packager
dist/                     Generated `.px` archives and `index.json` (gitignored)
```

## Available Commands

```bash
npm ci           # Install dev dependencies (SCARF_ANALYTICS=false recommended)
npm run typecheck
npm test         # Run unit tests for extensions and packager
npm run build    # Bundle all extensions into dist/<id>.px and dist/index.json
```

## Package Format (`.px`) & Index

Each extension under `sources/<id>/` (excluding `_template`) is compiled with `esbuild` (`platform: "neutral"`, `format: "iife"`, `target: "es2022"`) and packaged into a deterministic ZIP archive at `dist/<id>.px`:

- `Payload/source.json` — Validated extension manifest (`id`, `name`, `version`, `baseUrl`, `allowedHosts`, `jpProxyPolicy`, `contentRating`, `languages`, `capabilities`)
- `Payload/main.js` — Bundled script attaching `browse`, `search`, `getWorkDetail`, and `getDownloadPlan` onto `globalThis`
- `Payload/settings.json` — Optional user-configurable settings schema
- `Payload/filters.json` — Optional browse/search filter schema

`dist/index.json` advertises `schemaVersion: 1`, `repository`, and each package's metadata alongside its SHA-256 checksum so Phonarr can verify integrity before staging.

## Adding a New Extension

1. Copy `sources/_template/` to `sources/<your-id>/`.
2. Update `source.json`:
   - `id` must match the folder name (`lowercase-alphanumeric-hyphens`).
   - Declare every host the extension accesses in `allowedHosts` (exact host or `*.example.com` wildcard).
   - Choose `jpProxyPolicy` (`"never"`, `"fallback_403_451"`, or `"always"`), `contentRating`, `languages`, and `capabilities`.
3. Define optional `settings.json` and `filters.json`.
4. Implement and export `browse`, `search`, `getWorkDetail`, and `getDownloadPlan` in `src/index.ts` using `requirePhonarrHost()` from `@phonarr/sdk`:
   - Prefer returning a `FileTreeDownloadPlan` (`kind: "file_tree"`) whenever an upstream exposes track/file trees so `phonarr_core`'s `ArchiveClassifier` can prune redundant lossy folders before downloading.
   - Use `ArchiveDownloadPlan` (`kind: "archive"`) only when the upstream serves monolithic archives.
5. Add unit tests under `tests/` mocking `globalThis.phonarrHost`, then run `npm run typecheck && npm test && npm run build`.

## Registering in Phonarr

1. Publish `dist/index.json` and every `dist/<id>.px` file at a reachable HTTPS origin (for example GitHub Releases or GitHub Pages). When hosting archives at a separate URL prefix, set `PHONARR_EXTENSIONS_DOWNLOAD_BASE_URL` before running `npm run build`.
2. Add the published `index.json` URL in Phonarr's extension repository settings.
3. Phonarr fetches `index.json`, validates each `.px` archive against its declared `sha256` and `allowedHosts`, and executes the bundled `Payload/main.js` inside its isolated runtime with `globalThis.phonarrHost`.
