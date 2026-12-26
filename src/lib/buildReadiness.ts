import type { ProjectInspection } from '../types';

export const PACKAGE_ID_RE = /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/i;

export function isValidPackageId(value: string): boolean {
  return PACKAGE_ID_RE.test(value.trim());
}

export function packageIdHint(appName: string, packageName: string): string {
  const hasAppName = appName.trim().length > 0;
  const trimmedPkg = packageName.trim();
  const validPackageId = isValidPackageId(packageName);

  if (!hasAppName && !trimmedPkg) {
    return 'Upload a project or enter an app name and reverse-domain package ID (e.g. com.example.myapp).';
  }
  if (!hasAppName && !validPackageId) {
    return 'Add an app name and update the package ID to reverse-domain format (e.g. com.example.myapp).';
  }
  if (!hasAppName) {
    return 'Enter an app name — this label appears beneath your icon on Android.';
  }
  if (!trimmedPkg) {
    const slug = appName.trim().toLowerCase().replace(/[^a-z0-9]+/g, '') || 'myapp';
    return `Enter a package ID, such as com.packapk.${slug}.`;
  }
  if (!validPackageId) {
    if (!trimmedPkg.includes('.')) {
      const slug = trimmedPkg.replace(/[^a-z0-9_]/gi, '').toLowerCase() || 'myapp';
      return `Include at least one dot for reverse-domain format (e.g. com.packapk.${slug}).`;
    }
    if (trimmedPkg.startsWith('.') || trimmedPkg.endsWith('.') || trimmedPkg.includes('..')) {
      return 'Remove leading, trailing, or consecutive dots from your package ID.';
    }
    if (trimmedPkg.split('.').some((seg) => /^[0-9_]/.test(seg))) {
      return 'Each part of the package ID must start with a letter (e.g. com.app.v2game).';
    }
    return 'Use only lowercase letters, numbers, underscores, and dots (e.g. com.example.myapp).';
  }
  return '';
}

export interface ReadinessCheck {
  key: 'entry' | 'identity';
  ok: boolean;
  label: string;
  hint: string;
  targetId: string;
}

interface ReadinessInput {
  inspection: ProjectInspection | null;
  inspecting: boolean;
  appName: string;
  packageName: string;
  errorMsg: string | null;
}

export function getReadinessChecks({
  inspection,
  inspecting,
  appName,
  packageName,
  errorMsg,
}: ReadinessInput): ReadinessCheck[] {
  const hasEntryPoint = Boolean(inspection && inspection.entryFile);
  const hasAppName = appName.trim().length > 0;
  const validPackageId = isValidPackageId(packageName);

  let entryHint =
    'Drop a .zip, folder, or .html file in step 1 containing index.html, src/main.tsx, or a dist/ build.';
  if (inspecting) {
    entryHint = 'Scanning your uploaded files for an entry point...';
  } else if (!inspection && errorMsg) {
    entryHint =
      'Check that your upload includes an index.html or a valid React/Vite entry file (like src/main.tsx).';
  } else if (inspection && !inspection.entryFile) {
    entryHint = 'No entry file found in this project. Add an index.html or src/main.tsx and re-upload.';
  }

  return [
    {
      key: 'entry',
      ok: hasEntryPoint,
      label: 'Project entry point detected',
      hint: entryHint,
      targetId: 'upload-section',
    },
    {
      key: 'identity',
      ok: hasAppName && validPackageId,
      label: 'Valid app name and package ID',
      hint: packageIdHint(appName, packageName),
      targetId: !hasAppName ? 'app-name' : 'package-name',
    },
  ];
}

export function focusChecklistTarget(targetId: string): void {
  if (!targetId) return;
  const el = document.getElementById(targetId);
  if (!el) return;
  el.scrollIntoView({ behavior: 'smooth', block: 'center' });
  if (el instanceof HTMLInputElement) {
    el.focus({ preventScroll: true });
  }
}
