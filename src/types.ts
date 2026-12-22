export interface ProjectInspection {
  detectedType: string;
  mode: 'prebuilt' | 'bundle-source' | 'single-html' | 'single-script';
  suggestedAppName: string;
  suggestedPackageId: string;
  suggestedVersion: string;
  entryFile: string;
  htmlFile?: string;
  prebuiltDir?: string;
  sourceEntry?: string;
  projectRoot?: string;
  fileCount: number;
  totalBytes: number;
  hasTailwind: boolean;
  dependencies: string[];
  warnings: string[];
  filePreview: Array<{ path: string; size: number }>;
}

export type BuildStage = 'upload' | 'inspect' | 'dependencies' | 'bundle' | 'css' | 'package' | 'sign';

/** Error body returned by /api/inspect and /api/build. */
export interface ApiError {
  error: string;
  stage?: BuildStage;
  code?: string;
  hint?: string;
  details?: string[];
}

export interface ZipEntryMeta {
  name: string;
  method: 'STORE' | 'DEFLATE';
  uncompressedSize: number;
  compressedSize: number;
  crc32: string;
  aligned4: boolean;
  dataOffset: number;
}

export interface BuildMeta {
  id: string;
  fileName: string;
  sourceFileName: string;
  appName: string;
  packageName: string;
  versionName: string;
  versionCode: number;
  minSdkVersion: number;
  targetSdkVersion: number;
  sizeBytes: number;
  sha256: string;
  certFingerprintSha256: string;
  signingScheme: string;
  detectedType: string;
  entryCount: number;
  createdAt: string;
  durationMs: number;
  iconPreviewDataUrl: string;
  warnings: string[];
  entries: ZipEntryMeta[];
}

export interface BuildResponse {
  build: BuildMeta;
  downloadPath: string;
  sourceDownloadPath: string;
  previewPath: string;
  previewHtml?: string;
  downloadUrl: string;
  qrDataUrl: string;
}

export type AppRoute = 'builder' | 'builds' | 'guide';

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function getInitials(name: string): string {
  const words = name
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
  if (words.length >= 2) return words[0][0] + words[1][0];
  if (words.length === 1) return words[0].slice(0, 2);
  return 'A';
}

export function isLightHex(hex: string): boolean {
  const cleaned = hex.replace('#', '');
  if (!/^[0-9a-fA-F]{6}$/.test(cleaned)) return false;
  const r = parseInt(cleaned.slice(0, 2), 16);
  const g = parseInt(cleaned.slice(2, 4), 16);
  const b = parseInt(cleaned.slice(4, 6), 16);
  return (0.299 * r + 0.587 * g + 0.114 * b) / 255 > 0.68;
}
