import type { ExtensionIndex, SourceManifest } from "@phonarr/sdk";

export interface BuildExtensionsOptions {
  rootDirectory?: string;
  distDirectory?: string;
  repository?: string;
  downloadBaseUrl?: string;
}

export function validateSourceManifest(raw: unknown, expectedId: string): SourceManifest;
export function buildAllExtensions(options?: BuildExtensionsOptions): Promise<ExtensionIndex>;
