import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  FileArchive,
  FolderOpen,
  ImagePlus,
  Loader2,
  ShieldCheck,
  Upload,
} from 'lucide-react';
import { PhonePreview } from './components/PhonePreview';
import { BuildsView } from './components/BuildsView';
import { InstallGuideView } from './components/InstallGuideView';
import {
  formatBytes,
  type ApiError,
  type AppRoute,
  type BuildMeta,
  type BuildResponse,
  type BuildStage,
  type ProjectInspection,
} from './types';
import {
  ApiRequestError,
  collectDroppedFiles,
  fromFileList,
  packUpload,
  readJsonResponse,
  streamBuild,
  type PackedUpload,
  type PickedFile,
} from './upload';

const COLOR_SWATCHES = [
  { label: 'Emerald', value: '#16a34a' },
  { label: 'Obsidian', value: '#09090b' },
  { label: 'Sky', value: '#0284c7' },
  { label: 'Rose', value: '#e11d48' },
  { label: 'Amber', value: '#d97706' },
  { label: 'Orchid', value: '#a855f7' },
];

const OPTIONAL_PERMISSIONS = [
  { id: 'android.permission.CAMERA', label: 'Camera', desc: 'Photo capture and QR scanning' },
  { id: 'android.permission.RECORD_AUDIO', label: 'Microphone', desc: 'Voice and audio recording' },
  { id: 'android.permission.ACCESS_FINE_LOCATION', label: 'Location', desc: 'GPS and geolocation API' },
  { id: 'android.permission.POST_NOTIFICATIONS', label: 'Notifications', desc: 'Local alert banners' },
  { id: 'android.permission.VIBRATE', label: 'Vibration', desc: 'Haptic feedback' },
];

const STAGE_PROGRESS: Record<BuildStage, { pct: number; label: string }> = {
  upload: { pct: 6, label: 'Uploading project' },
  inspect: { pct: 12, label: 'Inspecting project files' },
  dependencies: { pct: 30, label: 'Installing npm packages' },
  bundle: { pct: 60, label: 'Bundling web application' },
  css: { pct: 70, label: 'Compiling styles' },
  package: { pct: 82, label: 'Compiling manifest, resources, and DEX' },
  sign: { pct: 94, label: 'Signing APK (v1 + v2)' },
};

const PACKAGE_ID_RE = /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/i;

export default function App() {
  const [route, setRoute] = useState<AppRoute>('builder');

  // Upload & inspection state
  const [packedUpload, setPackedUpload] = useState<PackedUpload | null>(null);
  const [uploadId, setUploadId] = useState<string | null>(null);
  const [inspection, setInspection] = useState<ProjectInspection | null>(null);
  const [inspecting, setInspecting] = useState(false);
  const [inspectingLabel, setInspectingLabel] = useState('Inspecting project files...');
  const [isDragging, setIsDragging] = useState(false);
  const [showFilesList, setShowFilesList] = useState(false);
  const [localPreviewHtml, setLocalPreviewHtml] = useState<string | null>(null);

  // App config state
  const [appName, setAppName] = useState('');
  const [packageName, setPackageName] = useState('');
  const [versionName, setVersionName] = useState('1.0.0');
  const [versionCode, setVersionCode] = useState(1);
  const [isUpdate, setIsUpdate] = useState(false);
  const [themeColor, setThemeColor] = useState('#16a34a');
  const [backgroundColor, setBackgroundColor] = useState('#09090b');
  const [orientation, setOrientation] = useState<'unspecified' | 'portrait' | 'landscape'>('unspecified');
  const [fullscreen, setFullscreen] = useState(false);
  const [minSdkVersion, setMinSdkVersion] = useState(24);
  const [usesCleartextTraffic, setUsesCleartextTraffic] = useState(true);
  const [permissions, setPermissions] = useState<string[]>(['android.permission.INTERNET']);
  const [iconFile, setIconFile] = useState<File | null>(null);
  const [iconDataUrl, setIconDataUrl] = useState<string | null>(null);
  const [iconError, setIconError] = useState<string | null>(null);
  const [showAdvanced, setShowAdvanced] = useState(false);

  // Build state
  const [building, setBuilding] = useState(false);
  const [buildStage, setBuildStage] = useState<{ stage: BuildStage; message: string }>({ stage: 'upload', message: '' });
  const [buildResult, setBuildResult] = useState<BuildResponse | null>(null);
  const [showContents, setShowContents] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [errorInfo, setErrorInfo] = useState<ApiError | null>(null);
  const [showErrorDetails, setShowErrorDetails] = useState(false);

  // Builds list state
  const [builds, setBuilds] = useState<BuildMeta[]>([]);
  const [buildsLoading, setBuildsLoading] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);
  const iconInputRef = useRef<HTMLInputElement>(null);

  const fetchBuilds = useCallback(async () => {
    setBuildsLoading(true);
    try {
      const resp = await fetch('/api/builds');
      if (resp.ok) {
        const data = (await resp.json()) as { builds: BuildMeta[] };
        setBuilds(data.builds || []);
      }
    } catch {
      // ignore transient error
    } finally {
      setBuildsLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchBuilds();
  }, [fetchBuilds]);

  const showError = (err: unknown, fallback: string) => {
    if (err instanceof ApiRequestError) {
      setErrorMsg(err.info.error || fallback);
      setErrorInfo(err.info);
    } else {
      setErrorMsg(err instanceof Error ? err.message : fallback);
      setErrorInfo(null);
    }
    setShowErrorDetails(false);
  };

  const clearError = () => {
    setErrorMsg(null);
    setErrorInfo(null);
  };

  const resetBuilder = () => {
    setPackedUpload(null);
    setUploadId(null);
    setInspection(null);
    setLocalPreviewHtml(null);
    setBuildResult(null);
    clearError();
    setShowFilesList(false);
    setShowContents(false);
    setAppName('');
    setPackageName('');
    setVersionName('1.0.0');
    setVersionCode(1);
    setIsUpdate(false);
    setIconFile(null);
    setIconDataUrl(null);
    setIconError(null);
    setRoute('builder');
  };

  const applyInspection = (insp: ProjectInspection) => {
    setInspection(insp);
    setAppName(insp.suggestedAppName);
    setPackageName(insp.suggestedPackageId);
    setVersionName(insp.suggestedVersion);
    setBuildResult(null);
    clearError();
  };

  const uploadForm = (packed: PackedUpload) => {
    const form = new FormData();
    form.append('files', packed.blob, packed.name);
    form.append('relativePaths', JSON.stringify([packed.name]));
    form.append('label', packed.label);
    return form;
  };

  const handleFilesSelected = async (picked: PickedFile[]) => {
    if (picked.length === 0) return;

    clearError();
    setInspecting(true);
    setInspectingLabel(picked.length > 1 ? `Packing ${picked.length} files...` : 'Inspecting project files...');
    setPackedUpload(null);
    setUploadId(null);
    setBuildResult(null);
    setLocalPreviewHtml(null);

    if (picked.length === 1 && /\.html?$/i.test(picked[0].file.name)) {
      try {
        setLocalPreviewHtml(await picked[0].file.text());
      } catch {
        setLocalPreviewHtml(null);
      }
    }

    try {
      const packed = await packUpload(picked);
      setInspectingLabel('Inspecting project files...');
      const resp = await fetch('/api/inspect', { method: 'POST', body: uploadForm(packed) });
      const data = await readJsonResponse<{ inspection: ProjectInspection; uploadId?: string }>(resp);
      setPackedUpload(packed);
      setUploadId(data.uploadId ?? null);
      applyInspection(data.inspection);
    } catch (err) {
      setInspection(null);
      setPackedUpload(null);
      showError(err, 'Failed to read uploaded files.');
    } finally {
      setInspecting(false);
    }
  };

  const handleIconUpload = (file: File | undefined) => {
    if (!file) return;
    if (!file.type.startsWith('image/png')) {
      const msg = 'Please upload a PNG image for your launcher icon.';
      setIconError(msg);
      setErrorMsg(msg);
      return;
    }
    setIconError(null);
    setErrorMsg(null);
    setIconFile(file);
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') setIconDataUrl(reader.result);
    };
    reader.readAsDataURL(file);
  };

  const togglePermission = (permId: string) => {
    setPermissions((prev) =>
      prev.includes(permId) ? prev.filter((p) => p !== permId) : [...prev, permId],
    );
  };

  const validPackageId = useMemo(() => PACKAGE_ID_RE.test(packageName.trim()), [packageName]);

  const canBuild = Boolean(
    inspection &&
      appName.trim().length > 0 &&
      validPackageId &&
      !building &&
      !inspecting,
  );

  const handleBuild = async () => {
    if (!canBuild || !inspection || !packedUpload) return;
    clearError();
    setBuilding(true);
    setBuildStage({ stage: 'upload', message: '' });

    try {
      const normalizedPackage = packageName.trim().toLowerCase();
      const latestExistingCode = builds
        .filter((b) => b.packageName.toLowerCase() === normalizedPackage)
        .reduce((max, b) => Math.max(max, b.versionCode || 1), 0);
      const computedVersionCode = isUpdate
        ? Math.max(latestExistingCode, versionCode, 1) + 1
        : 1;

      const makeForm = (includeFiles: boolean) => {
        const form = includeFiles ? uploadForm(packedUpload) : new FormData();
        if (!includeFiles && uploadId) form.append('uploadId', uploadId);
        form.append('appName', appName.trim());
        form.append('packageName', normalizedPackage);
        form.append('versionName', versionName.trim() || '1.0.0');
        form.append('versionCode', String(computedVersionCode));
        form.append('minSdkVersion', String(minSdkVersion));
        form.append('targetSdkVersion', '34');
        form.append('orientation', orientation);
        form.append('fullscreen', String(fullscreen));
        form.append('usesCleartextTraffic', String(usesCleartextTraffic));
        form.append('themeColor', themeColor);
        form.append('backgroundColor', backgroundColor);
        form.append('permissions', JSON.stringify(permissions));
        if (iconFile) form.append('icon', iconFile, iconFile.name);
        return form;
      };

      const onProgress = (stage: BuildStage, message: string) => setBuildStage({ stage, message });
      let result: BuildResponse;
      try {
        // Reuse the upload the server already has; fall back to re-uploading if it expired
        result = await streamBuild(makeForm(!uploadId), onProgress);
      } catch (err) {
        if (uploadId && err instanceof ApiRequestError && err.info.hint === 'UPLOAD_EXPIRED') {
          setUploadId(null);
          result = await streamBuild(makeForm(true), onProgress);
        } else {
          throw err;
        }
      }

      setBuildStage({ stage: 'sign', message: 'Done' });
      setVersionCode(result.build.versionCode);
      setBuildResult(result);
      fetchBuilds();
    } catch (err) {
      showError(err, 'Could not build APK.');
    } finally {
      setBuilding(false);
    }
  };

  const handleOpenBuild = async (id: string) => {
    setErrorMsg(null);
    try {
      const resp = await fetch(`/api/builds/${id}`);
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || 'Build not found.');
      const result = data as BuildResponse;
      setBuildResult(result);
      setAppName(result.build.appName);
      setPackageName(result.build.packageName);
      setVersionName(result.build.versionName);
      setVersionCode(result.build.versionCode);
      setIsUpdate(false);
      setIconDataUrl(result.build.iconPreviewDataUrl);
      setRoute('builder');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to load build.');
    }
  };

  const handleDeleteBuild = async (id: string) => {
    try {
      const resp = await fetch(`/api/builds/${id}`, { method: 'DELETE' });
      if (resp.ok) {
        setBuilds((prev) => prev.filter((b) => b.id !== id));
        if (buildResult?.build.id === id) setBuildResult(null);
      }
    } catch {
      // ignore
    }
  };

  const copyText = async (key: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 1800);
    } catch {
      // clipboard blocked
    }
  };

  const onDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    try {
      const picked = await collectDroppedFiles(e.dataTransfer);
      if (picked.length > 0) handleFilesSelected(picked);
    } catch (err) {
      showError(err, 'Could not read the dropped files.');
    }
  };

  const hasEntryPoint = Boolean(inspection && inspection.entryFile);
  const hasAppName = appName.trim().length > 0;
  const hasSigningError = Boolean(errorMsg && /\b(sign|signing|key|keystore|cert|certificate)\b/i.test(errorMsg));
  const iconReady = !iconError;
  const signingReady = !hasSigningError;

  const readinessItems = useMemo(() => {
    const trimmedPkg = packageName.trim();
    let entryHint = 'Drop a .zip, folder, or .html file in step 1 containing index.html, src/main.tsx, or a dist/ build.';
    if (inspecting) {
      entryHint = 'Scanning your uploaded files for an entry point...';
    } else if (!inspection && errorMsg && !hasSigningError && !iconError) {
      entryHint = 'Check that your upload includes an index.html or a valid React/Vite entry file (like src/main.tsx).';
    } else if (inspection && !inspection.entryFile) {
      entryHint = 'No entry file found in this project. Add an index.html or src/main.tsx and re-upload.';
    }

    let identityHint = '';
    if (!hasAppName && !trimmedPkg) {
      identityHint = 'Upload a project or enter an app name and reverse-domain package ID (e.g. com.example.myapp) in step 2.';
    } else if (!hasAppName && !validPackageId) {
      identityHint = 'Add an app name and update the package ID to reverse-domain format (e.g. com.example.myapp).';
    } else if (!hasAppName) {
      identityHint = 'Enter an app name in step 2 — this label appears beneath your icon on Android.';
    } else if (!trimmedPkg) {
      const slug = appName.trim().toLowerCase().replace(/[^a-z0-9]+/g, '') || 'myapp';
      identityHint = `Enter a package ID in step 2, such as com.packapk.${slug}.`;
    } else if (!validPackageId) {
      if (!trimmedPkg.includes('.')) {
        identityHint = `Include at least one dot for reverse-domain format (e.g. com.packapk.${trimmedPkg.replace(/[^a-z0-9_]/gi, '').toLowerCase() || 'myapp'}).`;
      } else if (trimmedPkg.startsWith('.') || trimmedPkg.endsWith('.') || trimmedPkg.includes('..')) {
        identityHint = 'Remove leading, trailing, or consecutive dots from your package ID.';
      } else if (trimmedPkg.split('.').some((seg) => /^[0-9_]/.test(seg))) {
        identityHint = 'Each part of the package ID must start with a letter (e.g. com.app.v2game).';
      } else {
        identityHint = 'Use only lowercase letters, numbers, underscores, and dots (e.g. com.example.myapp).';
      }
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
        hint: identityHint,
        targetId: !hasAppName ? 'app-name' : 'package-name',
      },
      {
        key: 'icon',
        ok: iconReady,
        label: iconFile ? 'Custom PNG launcher icon' : 'Auto-generated launcher icon',
        hint: 'Only PNG images are supported. Upload a square .png file in step 2, or remove it to use the auto-generated icon.',
        targetId: 'icon-section',
      },
      {
        key: 'signing',
        ok: signingReady,
        label: 'Persistent v1 + v2 signing key',
        hint: 'The server hit an issue accessing the signing key. Retry your build to regenerate a valid key.',
        targetId: '',
      },
    ];
  }, [hasEntryPoint, hasAppName, validPackageId, iconReady, signingReady, iconFile, inspecting, inspection, errorMsg, hasSigningError, iconError, packageName, appName]);

  const readinessScore = useMemo(() => {
    let score = 0;
    if (hasEntryPoint) score += 40;
    if (hasAppName && validPackageId) score += 30;
    if (iconReady) score += 15;
    if (signingReady) score += 15;
    return score;
  }, [hasEntryPoint, hasAppName, validPackageId, iconReady, signingReady]);

  const focusChecklistTarget = (targetId: string) => {
    if (!targetId) return;
    const el = document.getElementById(targetId);
    if (!el) return;
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    if (el instanceof HTMLInputElement) {
      el.focus({ preventScroll: true });
    }
  };

  return (
    <div className="min-h-screen bg-[#050506] text-zinc-100">
      {/* Strict 3-Zone Obsidian Top Bar */}
      <header className="sticky top-0 z-20 border-b border-white/[0.07] bg-[#08080a]/95 backdrop-blur-md">
        <div className="mx-auto flex h-14 max-w-[1280px] items-center justify-between gap-8 px-6">
          <button
            type="button"
            onClick={() => setRoute('builder')}
            className="font-display whitespace-nowrap shrink-0 text-lg font-extrabold tracking-tight text-white"
          >
            PackAPK
          </button>

          <nav className="flex items-center gap-6 text-sm font-medium">
            <button
              type="button"
              onClick={() => setRoute('builder')}
              className={`whitespace-nowrap shrink-0 border-b-2 py-4 transition-colors ${
                route === 'builder'
                  ? 'border-white text-white'
                  : 'border-transparent text-zinc-500 hover:text-zinc-200'
              }`}
            >
              Builder
            </button>
            <button
              type="button"
              onClick={() => {
                setRoute('builds');
                fetchBuilds();
              }}
              className={`whitespace-nowrap shrink-0 border-b-2 py-4 transition-colors ${
                route === 'builds'
                  ? 'border-white text-white'
                  : 'border-transparent text-zinc-500 hover:text-zinc-200'
              }`}
            >
              Builds
              {builds.length > 0 && (
                <span className="ml-1.5 font-mono text-xs text-zinc-500">
                  {builds.length}
                </span>
              )}
            </button>
            <button
              type="button"
              onClick={() => setRoute('guide')}
              className={`whitespace-nowrap shrink-0 border-b-2 py-4 transition-colors ${
                route === 'guide'
                  ? 'border-white text-white'
                  : 'border-transparent text-zinc-500 hover:text-zinc-200'
              }`}
            >
              Install guide
            </button>
          </nav>

          <button
            type="button"
            onClick={resetBuilder}
            className="whitespace-nowrap shrink-0 rounded-xl bg-white px-3.5 py-1.5 text-xs font-semibold text-zinc-950 transition-colors hover:bg-zinc-200"
          >
            New build
          </button>
        </div>
      </header>

      {route === 'builds' ? (
        <BuildsView
          builds={builds}
          loading={buildsLoading}
          onOpenBuild={handleOpenBuild}
          onDeleteBuild={handleDeleteBuild}
          onNewBuild={resetBuilder}
        />
      ) : route === 'guide' ? (
        <InstallGuideView />
      ) : (
        <main className="mx-auto w-full max-w-[1280px] px-6 py-8">
          {/* Editorial Heading */}
          <div className="mb-7 max-w-2xl">
            <h1
              className="text-3xl font-bold tracking-tight text-white sm:text-[34px]"
              style={{ textWrap: 'balance' }}
            >
              turn any web app into an installable APK.
            </h1>
            <p className="mt-2 text-[15px] leading-relaxed text-zinc-400">
              Upload a React, Vite, TypeScript, or HTML project zip, customize the icon and name, and download a signed Android package ready for your phone.
            </p>
          </div>

          {errorMsg && (
            <div
              role="alert"
              className="mb-6 rounded-2xl border border-rose-500/25 bg-rose-500/10 px-4 py-3 text-sm text-rose-200"
            >
              <div className="flex items-start gap-2.5">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
                <div className="min-w-0 flex-1">
                  <span>{errorMsg}</span>
                  {errorInfo?.stage && (
                    <span className="ml-2 font-mono text-[11px] text-rose-300/70">
                      [{errorInfo.stage}{errorInfo.code ? ` · ${errorInfo.code}` : ''}]
                    </span>
                  )}
                  {errorInfo?.hint && errorInfo.hint !== 'UPLOAD_EXPIRED' && (
                    <p className="mt-1 text-xs text-rose-200/80">{errorInfo.hint}</p>
                  )}
                  {errorInfo?.details && errorInfo.details.length > 0 && (
                    <div className="mt-2">
                      <button
                        type="button"
                        onClick={() => setShowErrorDetails((v) => !v)}
                        className="inline-flex items-center gap-1 text-xs font-medium text-rose-300 hover:text-white"
                      >
                        {showErrorDetails ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
                        {showErrorDetails ? 'Hide details' : 'Show details'}
                      </button>
                      {showErrorDetails && (
                        <pre className="mt-2 max-h-72 overflow-auto whitespace-pre-wrap break-words rounded-xl bg-black/40 p-3 font-mono text-[11px] leading-relaxed text-rose-100">
                          {errorInfo.details.join('\n')}
                        </pre>
                      )}
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          <div className="flex flex-col gap-7 lg:flex-row lg:items-start">
            {/* Primary Left Column */}
            <div className="min-w-0 flex-1 space-y-5">
              {buildResult ? (
                /* Completed Build Result View */
                <section className="space-y-5">
                  <div className="rounded-[24px] border border-white/[0.07] bg-[#131316] p-6">
                    <div className="flex flex-wrap items-start justify-between gap-4">
                      <div className="flex items-center gap-4">
                        <img
                          src={buildResult.build.iconPreviewDataUrl}
                          alt={`${buildResult.build.appName} icon`}
                          referrerPolicy="no-referrer"
                          className="h-14 w-14 shrink-0 rounded-[16px] object-cover ring-1 ring-white/10"
                        />
                        <div>
                          <div className="flex items-center gap-1.5 text-xs font-medium text-emerald-400">
                            <Check className="h-3.5 w-3.5" />
                            <span>Signed and ready</span>
                          </div>
                          <h2 className="mt-0.5 text-2xl font-bold tracking-tight text-white">
                            {buildResult.build.appName}
                          </h2>
                          <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-zinc-400">
                            <span className="font-mono">{buildResult.build.fileName}</span>
                            <span aria-hidden="true">·</span>
                            <span>Android {(buildResult.build.minSdkVersion - 17).toFixed(0)}+</span>
                          </div>
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={() => setBuildResult(null)}
                        className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-xl border border-white/[0.09] bg-[#1c1c21] px-3 py-1.5 text-xs font-medium text-zinc-200 transition-colors hover:bg-[#27272e] hover:text-white"
                      >
                        <ArrowLeft className="h-3.5 w-3.5" />
                        Edit & rebuild
                      </button>
                    </div>

                    {/* Screenshot-inspired Metric Bento Row */}
                    <div className="mt-6 grid grid-cols-1 gap-3 sm:grid-cols-3">
                      <div className="rounded-[18px] bg-[#1a1a1f] p-4">
                        <div className="text-xs font-medium text-zinc-400">Package size</div>
                        <div className="mt-2 font-mono text-2xl font-semibold text-white">
                          {formatBytes(buildResult.build.sizeBytes)}
                        </div>
                        <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-white/[0.08]">
                          <div className="h-full w-4/5 rounded-full bg-emerald-500" />
                        </div>
                      </div>

                      <div className="rounded-[18px] bg-[#1a1a1f] p-4">
                        <div className="text-xs font-medium text-zinc-400">Entries packed</div>
                        <div className="mt-2 font-mono text-2xl font-semibold text-white">
                          {buildResult.build.entryCount}
                        </div>
                        <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-white/[0.08]">
                          <div className="h-full w-3/4 rounded-full bg-sky-400" />
                        </div>
                      </div>

                      <div className="rounded-[18px] bg-[#1a1a1f] p-4">
                        <div className="text-xs font-medium text-zinc-400">Compile time</div>
                        <div className="mt-2 font-mono text-2xl font-semibold text-white">
                          {(buildResult.build.durationMs / 1000).toFixed(2)}s
                        </div>
                        <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-white/[0.08]">
                          <div className="h-full w-2/3 rounded-full bg-amber-400" />
                        </div>
                      </div>
                    </div>

                    {/* Primary Download Actions */}
                    <div className="mt-6 flex flex-wrap items-center gap-3">
                      <a
                        href={buildResult.downloadPath}
                        download={buildResult.build.fileName}
                        className="inline-flex h-11 items-center gap-2 whitespace-nowrap shrink-0 rounded-xl bg-white px-5 text-sm font-semibold text-zinc-950 transition-colors hover:bg-zinc-200"
                      >
                        <Download className="h-4 w-4" />
                        Download APK
                      </a>
                      <a
                        href={buildResult.sourceDownloadPath}
                        download={buildResult.build.sourceFileName}
                        className="inline-flex h-11 items-center gap-2 whitespace-nowrap shrink-0 rounded-xl border border-white/[0.09] bg-[#1c1c21] px-4 text-sm font-medium text-zinc-100 transition-colors hover:bg-[#27272e]"
                      >
                        <FileArchive className="h-4 w-4 text-zinc-400" />
                        Android source (.zip)
                      </a>
                      <button
                        type="button"
                        onClick={() => copyText('url', buildResult.downloadUrl)}
                        className="inline-flex h-11 items-center gap-2 whitespace-nowrap shrink-0 rounded-xl border border-white/[0.09] bg-[#1c1c21] px-4 text-sm font-medium text-zinc-200 transition-colors hover:bg-[#27272e]"
                      >
                        {copiedKey === 'url' ? (
                          <Check className="h-4 w-4 text-emerald-400" />
                        ) : (
                          <Copy className="h-4 w-4 text-zinc-400" />
                        )}
                        {copiedKey === 'url' ? 'Link copied' : 'Copy download link'}
                      </button>
                    </div>

                    {/* QR + Metadata Split */}
                    <div className="mt-7 grid grid-cols-1 gap-8 border-t border-white/[0.07] pt-6 md:grid-cols-[200px_1fr]">
                      <div className="flex flex-col items-center md:items-start">
                        <div className="overflow-hidden rounded-2xl bg-white p-2.5">
                          <img
                            src={buildResult.qrDataUrl}
                            alt="QR code to download APK"
                            className="block h-[176px] w-[176px]"
                          />
                        </div>
                        <p className="mt-2.5 text-center text-xs leading-relaxed text-zinc-400 md:text-left">
                          Scan with your Android camera to download directly to your phone.
                        </p>
                      </div>

                      <div className="flex flex-col justify-between gap-4">
                        <dl className="divide-y divide-white/[0.06] text-sm">
                          <div className="flex items-center justify-between gap-4 py-2.5">
                            <dt className="text-zinc-500">Package ID</dt>
                            <dd className="font-mono text-xs text-zinc-100">
                              {buildResult.build.packageName}
                            </dd>
                          </div>
                          <div className="flex items-center justify-between gap-4 py-2.5">
                            <dt className="text-zinc-500">Version</dt>
                            <dd className="font-mono text-xs text-zinc-100">
                              {buildResult.build.versionName} (code {buildResult.build.versionCode})
                            </dd>
                          </div>
                          <div className="flex items-center justify-between gap-4 py-2.5">
                            <dt className="text-zinc-500">Signing</dt>
                            <dd className="text-xs font-medium text-zinc-100">
                              {buildResult.build.signingScheme}
                            </dd>
                          </div>
                          <div className="flex items-center justify-between gap-4 py-2.5">
                            <dt className="text-zinc-500">Target SDK</dt>
                            <dd className="font-mono text-xs text-zinc-100">
                              API {buildResult.build.targetSdkVersion} (min {buildResult.build.minSdkVersion})
                            </dd>
                          </div>
                          <div className="flex items-center justify-between gap-4 py-2.5">
                            <dt className="shrink-0 text-zinc-500">SHA-256</dt>
                            <dd className="flex min-w-0 items-center gap-2">
                              <span className="truncate font-mono text-xs text-zinc-300">
                                {buildResult.build.sha256}
                              </span>
                              <button
                                type="button"
                                onClick={() => copyText('sha', buildResult.build.sha256)}
                                className="shrink-0 text-zinc-500 hover:text-white"
                                aria-label="Copy SHA-256 checksum"
                              >
                                {copiedKey === 'sha' ? (
                                  <Check className="h-3.5 w-3.5 text-emerald-400" />
                                ) : (
                                  <Copy className="h-3.5 w-3.5" />
                                )}
                              </button>
                            </dd>
                          </div>
                        </dl>

                        <button
                          type="button"
                          onClick={() => setRoute('guide')}
                          className="flex items-start gap-2.5 rounded-xl bg-emerald-500/[0.08] px-3.5 py-2.5 text-left text-xs text-emerald-200/90 transition-colors hover:bg-emerald-500/[0.12]"
                        >
                          <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
                          <span>
                            Play Protect prompts on all non-Play Store APKs. Tap <span className="font-medium text-white">More details &rarr; Install anyway</span> on your phone, or open the Install guide to learn why.
                          </span>
                        </button>
                      </div>
                    </div>

                    {buildResult.build.warnings.length > 0 && (
                      <div className="mt-5 rounded-xl border border-amber-500/25 bg-amber-500/10 px-4 py-3 text-xs text-amber-200">
                        {buildResult.build.warnings.map((w, i) => (
                          <p key={i}>{w}</p>
                        ))}
                      </div>
                    )}

                    {/* Expandable APK Contents Inspector */}
                    <div className="mt-6 border-t border-white/[0.07] pt-4">
                      <button
                        type="button"
                        onClick={() => setShowContents((v) => !v)}
                        className="flex w-full items-center justify-between py-1 text-left text-sm font-medium text-zinc-200 hover:text-white"
                      >
                        <span>Package contents ({buildResult.build.entryCount} entries)</span>
                        {showContents ? (
                          <ChevronDown className="h-4 w-4 text-zinc-500" />
                        ) : (
                          <ChevronRight className="h-4 w-4 text-zinc-500" />
                        )}
                      </button>

                      {showContents && (
                        <div className="mt-3 overflow-x-auto">
                          <table className="w-full min-w-[520px] border-collapse text-left text-xs">
                            <thead>
                              <tr className="border-b border-white/[0.07] text-zinc-500">
                                <th className="py-2 pr-4 font-medium">Entry</th>
                                <th className="py-2 pr-4 font-medium">Method</th>
                                <th className="py-2 pr-4 text-right font-medium">Size</th>
                                <th className="py-2 pr-4 text-right font-medium">Packed</th>
                                <th className="py-2 text-right font-medium">Align</th>
                              </tr>
                            </thead>
                            <tbody>
                              {buildResult.build.entries.map((entry) => (
                                <tr key={entry.name} className="border-b border-white/[0.04] last:border-b-0">
                                  <td className="py-2 pr-4 font-mono text-zinc-200">{entry.name}</td>
                                  <td className="py-2 pr-4 font-mono text-zinc-500">{entry.method}</td>
                                  <td className="py-2 pr-4 text-right font-mono text-zinc-300">
                                    {formatBytes(entry.uncompressedSize)}
                                  </td>
                                  <td className="py-2 pr-4 text-right font-mono text-zinc-300">
                                    {formatBytes(entry.compressedSize)}
                                  </td>
                                  <td className="py-2 text-right font-mono text-zinc-500">
                                    {entry.aligned4 ? '4B' : '1B'}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>
                  </div>
                </section>
              ) : (
                <>
                  {/* Step 1: Upload Project */}
                  <section id="upload-section" className="rounded-[24px] border border-white/[0.07] bg-[#131316] p-6">
                    <div className="flex items-center justify-between gap-4">
                      <h2 className="text-base font-semibold text-white">
                        1. Upload your web project
                      </h2>
                      {inspection && (
                        <button
                          type="button"
                          onClick={resetBuilder}
                          className="text-xs font-medium text-zinc-400 hover:text-white"
                        >
                          Change project
                        </button>
                      )}
                    </div>

                    <input
                      ref={fileInputRef}
                      type="file"
                      multiple
                      accept=".zip,.html,.htm,.tsx,.jsx,.ts,.js,.css,.json,.svg,.png,.jpg,.jpeg,.webp"
                      className="hidden"
                      onChange={(e) => {
                        if (e.target.files) handleFilesSelected(fromFileList(e.target.files));
                        e.target.value = '';
                      }}
                    />
                    <input
                      ref={folderInputRef}
                      type="file"
                      multiple
                      webkitdirectory=""
                      className="hidden"
                      onChange={(e) => {
                        if (e.target.files) handleFilesSelected(fromFileList(e.target.files));
                        e.target.value = '';
                      }}
                    />

                    {!inspection ? (
                      <div
                        onDragOver={(e) => {
                          e.preventDefault();
                          setIsDragging(true);
                        }}
                        onDragLeave={() => setIsDragging(false)}
                        onDrop={onDrop}
                        className={`mt-4 flex flex-col items-center justify-center rounded-[18px] border border-dashed px-6 py-11 text-center transition-colors ${
                          isDragging
                            ? 'border-emerald-400 bg-emerald-500/10'
                            : 'border-white/[0.14] bg-[#0b0b0e] hover:border-white/[0.26]'
                        }`}
                      >
                        {inspecting ? (
                          <Loader2 className="h-7 w-7 animate-spin text-emerald-400" />
                        ) : (
                          <Upload className="h-7 w-7 text-zinc-400" />
                        )}
                        <p className="mt-3 text-sm font-medium text-white">
                          {inspecting
                            ? inspectingLabel
                            : 'Drop your .zip, folder, or files here'}
                        </p>
                        <p className="mt-1 text-xs text-zinc-500">
                          Supports React, Vite, TypeScript, Tailwind, dist/ builds, and single HTML files
                        </p>
                        <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
                          <button
                            type="button"
                            onClick={() => fileInputRef.current?.click()}
                            className="inline-flex h-10 items-center gap-2 whitespace-nowrap shrink-0 rounded-xl bg-white px-4 text-sm font-semibold text-zinc-950 transition-colors hover:bg-zinc-200"
                          >
                            <FileArchive className="h-4 w-4" />
                            Choose zip or files
                          </button>
                          <button
                            type="button"
                            onClick={() => folderInputRef.current?.click()}
                            className="inline-flex h-10 items-center gap-2 whitespace-nowrap shrink-0 rounded-xl border border-white/[0.1] bg-[#1a1a1f] px-4 text-sm font-medium text-zinc-200 transition-colors hover:bg-[#24242a] hover:text-white"
                          >
                            <FolderOpen className="h-4 w-4 text-zinc-400" />
                            Choose folder
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="mt-4">
                        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-white/[0.06] pt-4">
                          <div className="flex flex-wrap items-center gap-2 text-sm text-zinc-300">
                            <span className="font-medium text-white">{inspection.detectedType}</span>
                            <span aria-hidden="true" className="text-zinc-600">·</span>
                            <span className="font-mono text-xs text-zinc-400">{inspection.entryFile}</span>
                            <span aria-hidden="true" className="text-zinc-600">·</span>
                            <span className="text-xs text-zinc-400 tabular-nums">
                              {inspection.fileCount} {inspection.fileCount === 1 ? 'file' : 'files'}
                            </span>
                            <span aria-hidden="true" className="text-zinc-600">·</span>
                            <span className="font-mono text-xs text-zinc-400">
                              {formatBytes(inspection.totalBytes)}
                            </span>
                          </div>

                          <button
                            type="button"
                            onClick={() => setShowFilesList((v) => !v)}
                            className="inline-flex items-center gap-1 text-xs font-medium text-zinc-400 hover:text-white"
                          >
                            {showFilesList ? 'Hide files' : 'View files'}
                            {showFilesList ? (
                              <ChevronDown className="h-3.5 w-3.5" />
                            ) : (
                              <ChevronRight className="h-3.5 w-3.5" />
                            )}
                          </button>
                        </div>

                        {showFilesList && (
                          <div className="mt-3 max-h-48 overflow-y-auto border-t border-white/[0.06] pt-2">
                            {inspection.filePreview.map((file) => (
                              <div
                                key={file.path}
                                className="flex items-center justify-between py-1 text-xs"
                              >
                                <span className="truncate font-mono text-zinc-300">{file.path}</span>
                                <span className="ml-4 shrink-0 font-mono text-zinc-500">
                                  {formatBytes(file.size)}
                                </span>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </section>

                  {/* Step 2: App Details */}
                  <section className="rounded-[24px] border border-white/[0.07] bg-[#131316] p-6">
                    <h2 className="text-base font-semibold text-white">
                      2. App name and icon
                    </h2>

                    <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2">
                      <div>
                        <label
                          htmlFor="app-name"
                          className="mb-1.5 block text-xs font-medium text-zinc-400"
                        >
                          App name
                        </label>
                        <input
                          id="app-name"
                          type="text"
                          value={appName}
                          onChange={(e) => setAppName(e.target.value)}
                          placeholder="My App"
                          maxLength={48}
                          className="h-11 w-full rounded-xl border border-white/[0.08] bg-[#1a1a1f] px-3.5 text-sm text-white outline-none transition-colors placeholder:text-zinc-600 focus:border-white/30"
                        />
                      </div>

                      <div>
                        <label
                          htmlFor="package-name"
                          className="mb-1.5 block text-xs font-medium text-zinc-400"
                        >
                          Package ID
                        </label>
                        <input
                          id="package-name"
                          type="text"
                          value={packageName}
                          onChange={(e) => setPackageName(e.target.value.toLowerCase())}
                          placeholder="com.packapk.myapp"
                          className={`h-11 w-full rounded-xl border bg-[#1a1a1f] px-3.5 font-mono text-xs text-white outline-none transition-colors placeholder:text-zinc-600 ${
                            packageName && !validPackageId
                              ? 'border-rose-500/60 focus:border-rose-400'
                              : 'border-white/[0.08] focus:border-white/30'
                          }`}
                        />
                        {packageName && !validPackageId && (
                          <p className="mt-1 text-xs text-rose-400">
                            Use reverse-domain format like com.example.myapp
                          </p>
                        )}
                      </div>

                      <div>
                        <div className="flex items-start gap-2">
                          <div className="min-w-0 flex-1">
                            <label
                              htmlFor="version-name"
                              className="mb-1.5 block text-xs font-medium text-zinc-400"
                            >
                              Version
                            </label>
                            <input
                              id="version-name"
                              type="text"
                              value={versionName}
                              onChange={(e) => setVersionName(e.target.value)}
                              placeholder="1.0.0"
                              className="h-11 w-full rounded-xl border border-white/[0.08] bg-[#1a1a1f] px-3.5 font-mono text-xs text-white outline-none transition-colors focus:border-white/30"
                            />
                          </div>
                          <div className="w-32 shrink-0">
                            <span className="mb-1.5 block whitespace-nowrap text-xs font-medium text-zinc-400">
                              Update?
                            </span>
                            <div className="flex h-11 items-center gap-1 rounded-xl bg-[#1a1a1f] p-1">
                              {([
                                { value: false, label: 'No' },
                                { value: true, label: 'Yes' },
                              ] as const).map((opt) => (
                                <button
                                  key={opt.label}
                                  type="button"
                                  onClick={() => setIsUpdate(opt.value)}
                                  className={`h-full flex-1 whitespace-nowrap shrink-0 rounded-[9px] text-xs font-medium transition-colors ${
                                    isUpdate === opt.value
                                      ? 'bg-white text-zinc-950'
                                      : 'text-zinc-400 hover:text-white'
                                  }`}
                                >
                                  {opt.label}
                                </button>
                              ))}
                            </div>
                          </div>
                        </div>
                        <p className="mt-1.5 text-[11px] text-zinc-500">
                          {isUpdate
                            ? 'Installs cleanly over the older version on your phone.'
                            : 'Select Yes if this app is already installed on your phone.'}
                        </p>
                      </div>

                      <div>
                        <span className="mb-1.5 block text-xs font-medium text-zinc-400">
                          Orientation
                        </span>
                        <div className="flex h-11 items-center gap-1 rounded-xl bg-[#1a1a1f] p-1">
                          {(['unspecified', 'portrait', 'landscape'] as const).map((opt) => (
                            <button
                              key={opt}
                              type="button"
                              onClick={() => setOrientation(opt)}
                              className={`h-full flex-1 whitespace-nowrap shrink-0 rounded-[9px] text-xs font-medium transition-colors ${
                                orientation === opt
                                  ? 'bg-white text-zinc-950'
                                  : 'text-zinc-400 hover:text-white'
                              }`}
                            >
                              {opt === 'unspecified'
                                ? 'Auto'
                                : opt === 'portrait'
                                ? 'Portrait'
                                : 'Landscape'}
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>

                    {/* Theme Color & Icon Upload */}
                    <div className="mt-6 flex flex-wrap items-end justify-between gap-6 border-t border-white/[0.06] pt-5">
                      <div>
                        <span className="mb-2 block text-xs font-medium text-zinc-400">
                          Brand and status bar color
                        </span>
                        <div className="flex flex-wrap items-center gap-2">
                          {COLOR_SWATCHES.map((sw) => (
                            <button
                              key={sw.value}
                              type="button"
                              aria-label={sw.label}
                              onClick={() => setThemeColor(sw.value)}
                              className={`h-8 w-8 rounded-xl border-2 transition-transform hover:scale-105 ${
                                themeColor.toLowerCase() === sw.value.toLowerCase()
                                  ? 'border-white ring-2 ring-white/25'
                                  : 'border-white/10'
                              }`}
                              style={{ backgroundColor: sw.value }}
                            />
                          ))}
                          <label className="relative flex h-8 cursor-pointer items-center gap-1.5 rounded-xl border border-white/[0.1] bg-[#1a1a1f] px-2.5 text-xs font-mono text-zinc-200 hover:bg-[#24242a]">
                            <input
                              type="color"
                              value={themeColor}
                              onChange={(e) => setThemeColor(e.target.value)}
                              className="h-4 w-4 cursor-pointer rounded border-0 bg-transparent p-0"
                            />
                            <span>{themeColor.toUpperCase()}</span>
                          </label>
                        </div>
                      </div>

                      <div id="icon-section">
                        <span className="mb-2 block text-xs font-medium text-zinc-400">
                          Launcher icon
                        </span>
                        <input
                          ref={iconInputRef}
                          type="file"
                          accept="image/png"
                          className="hidden"
                          onChange={(e) => {
                            handleIconUpload(e.target.files?.[0]);
                            e.target.value = '';
                          }}
                        />
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => iconInputRef.current?.click()}
                            className="inline-flex h-9 items-center gap-2 whitespace-nowrap shrink-0 rounded-xl border border-white/[0.1] bg-[#1a1a1f] px-3.5 text-xs font-medium text-zinc-200 transition-colors hover:bg-[#24242a] hover:text-white"
                          >
                            <ImagePlus className="h-3.5 w-3.5 text-zinc-400" />
                            {iconFile ? 'Replace PNG' : 'Upload PNG'}
                          </button>
                          {(iconFile || iconError) && (
                            <button
                              type="button"
                              onClick={() => {
                                setIconFile(null);
                                setIconDataUrl(null);
                                setIconError(null);
                                if (errorMsg === iconError) setErrorMsg(null);
                              }}
                              className="text-xs font-medium text-zinc-400 hover:text-white"
                            >
                              Use auto
                            </button>
                          )}
                        </div>
                      </div>
                    </div>

                    {/* Expandable Advanced Options */}
                    <div className="mt-6 border-t border-white/[0.06] pt-4">
                      <button
                        type="button"
                        onClick={() => setShowAdvanced((v) => !v)}
                        className="flex w-full items-center justify-between py-1 text-left text-sm font-medium text-zinc-300 hover:text-white"
                      >
                        <span>Advanced Android settings</span>
                        {showAdvanced ? (
                          <ChevronDown className="h-4 w-4 text-zinc-500" />
                        ) : (
                          <ChevronRight className="h-4 w-4 text-zinc-500" />
                        )}
                      </button>

                      {showAdvanced && (
                        <div className="mt-4 space-y-5 pt-1">
                          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                            <div>
                              <label
                                htmlFor="min-sdk"
                                className="mb-1.5 block text-xs font-medium text-zinc-400"
                              >
                                Minimum Android version
                              </label>
                              <select
                                id="min-sdk"
                                value={minSdkVersion}
                                onChange={(e) => setMinSdkVersion(Number(e.target.value))}
                                className="h-10 w-full rounded-xl border border-white/[0.08] bg-[#1a1a1f] px-3 text-sm text-white outline-none focus:border-white/30"
                              >
                                <option value={24}>Android 7.0 (API 24)</option>
                                <option value={26}>Android 8.0 (API 26)</option>
                                <option value={28}>Android 9.0 (API 28)</option>
                                <option value={29}>Android 10 (API 29)</option>
                                <option value={31}>Android 12 (API 31)</option>
                              </select>
                            </div>

                            <div>
                              <label
                                htmlFor="bg-color"
                                className="mb-1.5 block text-xs font-medium text-zinc-400"
                              >
                                WebView background
                              </label>
                              <label className="flex h-10 cursor-pointer items-center gap-2 rounded-xl border border-white/[0.08] bg-[#1a1a1f] px-3 font-mono text-xs text-zinc-200">
                                <input
                                  id="bg-color"
                                  type="color"
                                  value={backgroundColor}
                                  onChange={(e) => setBackgroundColor(e.target.value)}
                                  className="h-5 w-5 cursor-pointer rounded border-0 bg-transparent p-0"
                                />
                                <span>{backgroundColor.toUpperCase()}</span>
                              </label>
                            </div>
                          </div>

                          <div className="flex flex-wrap gap-6 text-sm text-zinc-300">
                            <label className="flex cursor-pointer items-center gap-2">
                              <input
                                type="checkbox"
                                checked={fullscreen}
                                onChange={(e) => setFullscreen(e.target.checked)}
                                className="h-4 w-4 rounded border-white/20 accent-emerald-500"
                              />
                              <span>Fullscreen (hide status bar)</span>
                            </label>
                            <label className="flex cursor-pointer items-center gap-2">
                              <input
                                type="checkbox"
                                checked={usesCleartextTraffic}
                                onChange={(e) => setUsesCleartextTraffic(e.target.checked)}
                                className="h-4 w-4 rounded border-white/20 accent-emerald-500"
                              />
                              <span>Allow HTTP network traffic</span>
                            </label>
                          </div>

                          <div>
                            <span className="mb-2 block text-xs font-medium text-zinc-400">
                              Optional device permissions (Internet is always included)
                            </span>
                            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                              {OPTIONAL_PERMISSIONS.map((perm) => (
                                <label
                                  key={perm.id}
                                  className="flex cursor-pointer items-start gap-2.5 rounded-xl bg-[#1a1a1f] px-3 py-2.5 text-sm text-zinc-200 transition-colors hover:bg-[#222228]"
                                >
                                  <input
                                    type="checkbox"
                                    checked={permissions.includes(perm.id)}
                                    onChange={() => togglePermission(perm.id)}
                                    className="mt-0.5 h-4 w-4 rounded border-white/20 accent-emerald-500"
                                  />
                                  <span>
                                    <span className="block font-medium text-white">{perm.label}</span>
                                    <span className="block text-xs text-zinc-500">{perm.desc}</span>
                                  </span>
                                </label>
                              ))}
                            </div>
                          </div>
                        </div>
                      )}
                    </div>
                  </section>

                  {/* Build Trigger */}
                  <div className="flex flex-col gap-3">
                    <button
                      type="button"
                      disabled={!canBuild}
                      onClick={handleBuild}
                      className={`inline-flex h-12 w-full items-center justify-center gap-2 rounded-2xl text-sm font-semibold transition-colors ${
                        canBuild
                          ? 'bg-white text-zinc-950 hover:bg-zinc-200'
                          : 'cursor-not-allowed bg-[#1c1c21] text-zinc-500'
                      }`}
                    >
                      {building ? (
                        <>
                          <Loader2 className="h-4 w-4 animate-spin" />
                          <span className="truncate">
                            {buildStage.message || STAGE_PROGRESS[buildStage.stage].label}...
                          </span>
                        </>
                      ) : (
                        <>
                          <Download className="h-4 w-4" />
                          <span>Build installable APK</span>
                        </>
                      )}
                    </button>

                    {building && (
                      <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/[0.08]">
                        <div
                          className="h-full rounded-full bg-emerald-500 transition-all duration-300"
                          style={{
                            width: `${STAGE_PROGRESS[buildStage.stage].pct}%`,
                          }}
                        />
                      </div>
                    )}

                    {!inspection && !building && (
                      <p className="text-center text-xs text-zinc-500">
                        Upload a project file above to enable building.
                      </p>
                    )}
                  </div>
                </>
              )}
            </div>

            {/* Right Sticky Obsidian Preview Rail */}
            <aside className="w-full shrink-0 lg:sticky lg:top-22 lg:w-[332px]">
              <div className="rounded-[26px] border border-white/[0.07] bg-[#131316] p-5">
                <PhonePreview
                  appName={appName}
                  themeColor={themeColor}
                  backgroundColor={backgroundColor}
                  fullscreen={fullscreen}
                  iconDataUrl={buildResult?.build.iconPreviewDataUrl ?? iconDataUrl}
                  previewSrcUrl={buildResult?.previewPath ?? null}
                  previewSrcDoc={buildResult ? (buildResult.previewHtml ?? null) : localPreviewHtml}
                  orientation={orientation}
                />

                {/* Screenshot-inspired Readiness Progress Bar */}
                <div className="mt-5 border-t border-white/[0.07] pt-4">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-zinc-400">Build readiness</span>
                    <span className="font-mono font-medium text-white">{readinessScore}%</span>
                  </div>
                  <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-white/[0.08]">
                    <div
                      className="h-full rounded-full bg-emerald-500 transition-all duration-300"
                      style={{ width: `${readinessScore}%` }}
                    />
                  </div>

                  <ul className="mt-4 space-y-2.5 text-xs">
                    {readinessItems.map((item) => (
                      <li key={item.key}>
                        {item.ok ? (
                          <div className="flex items-center gap-2">
                            <Check className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                            <span className="text-zinc-200">{item.label}</span>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => focusChecklistTarget(item.targetId)}
                            className={`flex w-full items-start gap-2 rounded-xl bg-white/[0.03] px-2.5 py-2 text-left transition-colors ${
                              item.targetId ? 'cursor-pointer hover:bg-white/[0.06]' : 'cursor-default'
                            }`}
                          >
                            <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400" />
                            <span className="min-w-0">
                              <span className="block font-medium text-zinc-200">{item.label}</span>
                              <span className="mt-0.5 block text-[11px] leading-relaxed text-zinc-400">
                                {item.hint}
                              </span>
                            </span>
                          </button>
                        )}
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            </aside>
          </div>
        </main>
      )}
    </div>
  );
}
