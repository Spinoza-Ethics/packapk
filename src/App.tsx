import { useCallback, useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { PhonePreview } from './components/PhonePreview';
import { BuildsView } from './components/BuildsView';
import { InstallGuideView } from './components/InstallGuideView';
import { SiteHeader } from './components/SiteHeader';
import { ErrorAlert } from './components/ErrorAlert';
import { PageHeading } from './components/PageHeading';
import { UploadCard } from './components/builder/UploadCard';
import { AppDetailsCard } from './components/builder/AppDetailsCard';
import { BuildCard } from './components/builder/BuildCard';
import { BuildResultView } from './components/builder/BuildResultView';
import { Toaster } from '@/components/ui/sonner';
import { Card } from '@/components/ui/card';
import { TooltipProvider } from '@/components/ui/tooltip';
import { useHashRoute } from './hooks/useHashRoute';
import { focusChecklistTarget, getReadinessChecks, isValidPackageId } from './lib/buildReadiness';
import { applyTheme, resolveTheme, saveTheme, type Theme } from './lib/theme';
import {
  type ApiError,
  type BuildMeta,
  type BuildResponse,
  type BuildStage,
  type ProjectInspection,
} from './types';
import {
  ApiRequestError,
  collectDroppedFiles,
  packUpload,
  readJsonResponse,
  streamBuild,
  type PackedUpload,
  type PickedFile,
} from './upload';

export default function App() {
  const [route, navigate] = useHashRoute();
  const [theme, setTheme] = useState<Theme>(() => resolveTheme());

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

  useEffect(() => {
    applyTheme(theme);
  }, [theme]);

  const toggleTheme = () => {
    setTheme((prev) => {
      const next: Theme = prev === 'dark' ? 'light' : 'dark';
      saveTheme(next);
      return next;
    });
  };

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

  useEffect(() => {
    if (route === 'builds') fetchBuilds();
  }, [route, fetchBuilds]);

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
    navigate('builder');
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
      setIconError('Please upload a PNG image for your launcher icon.');
      return;
    }
    setIconError(null);
    setIconFile(file);
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') setIconDataUrl(reader.result);
    };
    reader.readAsDataURL(file);
  };

  const handleUseAutoIcon = () => {
    setIconFile(null);
    setIconDataUrl(null);
    setIconError(null);
  };

  const togglePermission = (permId: string) => {
    setPermissions((prev) =>
      prev.includes(permId) ? prev.filter((p) => p !== permId) : [...prev, permId],
    );
  };

  const validPackageId = useMemo(() => isValidPackageId(packageName), [packageName]);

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
      navigate('builder');
    } catch (err) {
      showError(err, 'Failed to load build.');
    }
  };

  const handleDeleteBuild = async (id: string): Promise<boolean> => {
    try {
      const resp = await fetch(`/api/builds/${id}`, { method: 'DELETE' });
      if (!resp.ok) return false;
      setBuilds((prev) => prev.filter((b) => b.id !== id));
      if (buildResult?.build.id === id) setBuildResult(null);
      return true;
    } catch {
      return false;
    }
  };

  const copyText = async (key: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 1800);
      toast.success('Copied to clipboard');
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
      toast.error(err instanceof Error ? err.message : 'Could not read the dropped files.');
    }
  };

  const readinessChecks = useMemo(
    () => getReadinessChecks({ inspection, inspecting, appName, packageName, errorMsg }),
    [inspection, inspecting, appName, packageName, errorMsg],
  );

  const showNewBuild = Boolean(packedUpload || inspection || buildResult) || route !== 'builder';

  return (
    <TooltipProvider>
      <div className="min-h-screen bg-background text-foreground">
        <SiteHeader
          route={route}
          buildCount={builds.length}
          showNewBuild={showNewBuild}
          theme={theme}
          onNavigate={navigate}
          onNewBuild={resetBuilder}
          onToggleTheme={toggleTheme}
        />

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
          <main className="mx-auto w-full max-w-[1280px] px-4 py-8 sm:px-6">
            <PageHeading />

            {errorMsg && (
              <ErrorAlert
                message={errorMsg}
                info={errorInfo}
                showDetails={showErrorDetails}
                onToggleDetails={() => setShowErrorDetails((v) => !v)}
              />
            )}

            <div className="flex flex-col gap-7 lg:flex-row lg:items-start">
              <div className="min-w-0 flex-1 space-y-5">
                {buildResult ? (
                  <BuildResultView
                    result={buildResult}
                    copiedKey={copiedKey}
                    showContents={showContents}
                    onToggleContents={() => setShowContents((v) => !v)}
                    onCopy={copyText}
                    onEditRebuild={() => setBuildResult(null)}
                    onOpenGuide={() => navigate('guide')}
                  />
                ) : (
                  <>
                    <UploadCard
                      disabled={building}
                      inspecting={inspecting}
                      inspectingLabel={inspectingLabel}
                      isDragging={isDragging}
                      inspection={inspection}
                      showFilesList={showFilesList}
                      onFilesSelected={handleFilesSelected}
                      onDragStateChange={setIsDragging}
                      onDrop={onDrop}
                      onToggleFilesList={() => setShowFilesList((v) => !v)}
                      onReset={resetBuilder}
                    />

                    <AppDetailsCard
                      disabled={building}
                      appName={appName}
                      onAppNameChange={setAppName}
                      packageName={packageName}
                      onPackageNameChange={setPackageName}
                      validPackageId={validPackageId}
                      versionName={versionName}
                      onVersionNameChange={setVersionName}
                      isUpdate={isUpdate}
                      onIsUpdateChange={setIsUpdate}
                      orientation={orientation}
                      onOrientationChange={setOrientation}
                      themeColor={themeColor}
                      onThemeColorChange={setThemeColor}
                      backgroundColor={backgroundColor}
                      onBackgroundColorChange={setBackgroundColor}
                      minSdkVersion={minSdkVersion}
                      onMinSdkVersionChange={setMinSdkVersion}
                      fullscreen={fullscreen}
                      onFullscreenChange={setFullscreen}
                      usesCleartextTraffic={usesCleartextTraffic}
                      onUsesCleartextTrafficChange={setUsesCleartextTraffic}
                      permissions={permissions}
                      onTogglePermission={togglePermission}
                      iconFile={iconFile}
                      iconDataUrl={iconDataUrl}
                      iconError={iconError}
                      onIconUpload={handleIconUpload}
                      onUseAutoIcon={handleUseAutoIcon}
                      showAdvanced={showAdvanced}
                      onShowAdvancedChange={setShowAdvanced}
                    />

                    <BuildCard
                      checks={readinessChecks}
                      canBuild={canBuild}
                      building={building}
                      buildStage={buildStage}
                      onBuild={handleBuild}
                      onFocusTarget={focusChecklistTarget}
                    />
                  </>
                )}
              </div>

              <aside className="w-full shrink-0 lg:sticky lg:top-20 lg:w-[332px]">
                <Card className="gap-0 p-5">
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
                </Card>
              </aside>
            </div>
          </main>
        )}

        <Toaster theme={theme} position="bottom-right" richColors={false} />
      </div>
    </TooltipProvider>
  );
}
