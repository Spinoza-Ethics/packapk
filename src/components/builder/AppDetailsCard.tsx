import { useRef } from 'react';
import { ImagePlus } from 'lucide-react';
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from '@/components/ui/accordion';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Separator } from '@/components/ui/separator';
import { Switch } from '@/components/ui/switch';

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

const ORIENTATION_OPTIONS = [
  { value: 'unspecified', label: 'Auto' },
  { value: 'portrait', label: 'Portrait' },
  { value: 'landscape', label: 'Landscape' },
] as const;

const MIN_SDK_OPTIONS = [
  { value: 24, label: 'Android 7.0 (API 24)' },
  { value: 26, label: 'Android 8.0 (API 26)' },
  { value: 28, label: 'Android 9.0 (API 28)' },
  { value: 29, label: 'Android 10 (API 29)' },
  { value: 31, label: 'Android 12 (API 31)' },
];

type Orientation = 'unspecified' | 'portrait' | 'landscape';

interface AppDetailsCardProps {
  disabled: boolean;
  appName: string;
  onAppNameChange: (value: string) => void;
  packageName: string;
  onPackageNameChange: (value: string) => void;
  validPackageId: boolean;
  versionName: string;
  onVersionNameChange: (value: string) => void;
  isUpdate: boolean;
  onIsUpdateChange: (value: boolean) => void;
  orientation: Orientation;
  onOrientationChange: (value: Orientation) => void;
  themeColor: string;
  onThemeColorChange: (value: string) => void;
  backgroundColor: string;
  onBackgroundColorChange: (value: string) => void;
  minSdkVersion: number;
  onMinSdkVersionChange: (value: number) => void;
  fullscreen: boolean;
  onFullscreenChange: (value: boolean) => void;
  usesCleartextTraffic: boolean;
  onUsesCleartextTrafficChange: (value: boolean) => void;
  permissions: string[];
  onTogglePermission: (id: string) => void;
  iconFile: File | null;
  iconDataUrl: string | null;
  iconError: string | null;
  onIconUpload: (file: File | undefined) => void;
  onUseAutoIcon: () => void;
  showAdvanced: boolean;
  onShowAdvancedChange: (value: boolean) => void;
}

export function AppDetailsCard({
  disabled,
  appName,
  onAppNameChange,
  packageName,
  onPackageNameChange,
  validPackageId,
  versionName,
  onVersionNameChange,
  isUpdate,
  onIsUpdateChange,
  orientation,
  onOrientationChange,
  themeColor,
  onThemeColorChange,
  backgroundColor,
  onBackgroundColorChange,
  minSdkVersion,
  onMinSdkVersionChange,
  fullscreen,
  onFullscreenChange,
  usesCleartextTraffic,
  onUsesCleartextTrafficChange,
  permissions,
  onTogglePermission,
  iconFile,
  iconDataUrl,
  iconError,
  onIconUpload,
  onUseAutoIcon,
  showAdvanced,
  onShowAdvancedChange,
}: AppDetailsCardProps) {
  const iconInputRef = useRef<HTMLInputElement>(null);
  const packageInvalid = packageName.length > 0 && !validPackageId;

  return (
    <Card>
      <CardHeader>
        <div className="flex items-start gap-2.5">
          <span
            className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary/10 font-mono text-xs font-semibold text-primary"
            aria-hidden="true"
          >
            2
          </span>
          <div className="space-y-1">
            <h2 className="font-display text-base font-semibold leading-snug text-foreground">
              App details
            </h2>
            <CardDescription>
              Choose the name, look, and Android options for your app.
            </CardDescription>
          </div>
        </div>
      </CardHeader>

      <CardContent className="space-y-6">
        <section aria-labelledby="identity-heading">
          <h3
            id="identity-heading"
            className="text-xs font-semibold tracking-wide text-muted-foreground uppercase"
          >
            Identity
          </h3>

          <div className="mt-3 grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="app-name">App name</Label>
              <Input
                id="app-name"
                type="text"
                value={appName}
                onChange={(e) => onAppNameChange(e.target.value)}
                placeholder="My App"
                maxLength={48}
                disabled={disabled}
                className="h-10 text-sm"
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="package-name">Package ID</Label>
              <Input
                id="package-name"
                type="text"
                value={packageName}
                onChange={(e) => onPackageNameChange(e.target.value.toLowerCase())}
                placeholder="com.packapk.myapp"
                disabled={disabled}
                aria-invalid={packageInvalid || undefined}
                aria-describedby={
                  packageInvalid ? 'package-name-error package-name-help' : 'package-name-help'
                }
                className="h-10 font-mono text-xs"
              />
              {packageInvalid && (
                <p id="package-name-error" className="text-xs text-destructive">
                  Use reverse-domain format like com.example.myapp
                </p>
              )}
              <p id="package-name-help" className="text-xs text-muted-foreground">
                Unique ID like com.example.myapp
              </p>
            </div>
          </div>

          <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="version-name">Version</Label>
              <Input
                id="version-name"
                type="text"
                value={versionName}
                onChange={(e) => onVersionNameChange(e.target.value)}
                placeholder="1.0.0"
                disabled={disabled}
                className="h-10 font-mono text-xs"
              />
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-3">
                <Label htmlFor="is-update">Update an existing app</Label>
                <Switch
                  id="is-update"
                  checked={isUpdate}
                  onCheckedChange={onIsUpdateChange}
                  disabled={disabled}
                />
              </div>
              <p className="text-xs leading-relaxed text-muted-foreground">
                {isUpdate
                  ? 'Installs cleanly over the older version on your phone and bumps the version code.'
                  : 'Turn on if this app is already installed on your phone. It installs over the old version and bumps the version code.'}
              </p>
            </div>
          </div>

          <div className="mt-4 space-y-2">
            <span id="orientation-label" className="block text-sm font-medium text-foreground">
              Orientation
            </span>
            <RadioGroup
              aria-labelledby="orientation-label"
              value={orientation}
              onValueChange={(value) => onOrientationChange(value as Orientation)}
              disabled={disabled}
              className="grid grid-cols-3 gap-2"
            >
              {ORIENTATION_OPTIONS.map((opt) => (
                <Label
                  key={opt.value}
                  htmlFor={`orientation-${opt.value}`}
                  className="flex h-10 cursor-pointer items-center gap-2 rounded-lg border border-input px-3 text-sm font-normal has-data-[state=checked]:border-primary has-data-[state=checked]:bg-accent"
                >
                  <RadioGroupItem id={`orientation-${opt.value}`} value={opt.value} />
                  {opt.label}
                </Label>
              ))}
            </RadioGroup>
          </div>
        </section>

        <Separator />

        <section aria-labelledby="look-heading" className="space-y-4">
          <h3
            id="look-heading"
            className="text-xs font-semibold tracking-wide text-muted-foreground uppercase"
          >
            Look
          </h3>

          <div>
            <span className="mb-2 block text-sm font-medium text-foreground">
              Brand and status bar color
            </span>
            <div className="flex flex-wrap items-center gap-2">
              {COLOR_SWATCHES.map((sw) => {
                const selected = themeColor.toLowerCase() === sw.value.toLowerCase();
                return (
                  <button
                    key={sw.value}
                    type="button"
                    aria-label={sw.label}
                    aria-pressed={selected}
                    disabled={disabled}
                    onClick={() => onThemeColorChange(sw.value)}
                    className={`h-8 w-8 rounded-lg border-2 transition-transform hover:scale-105 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-50 ${
                      selected ? 'border-ring ring-2 ring-ring/40' : 'border-border'
                    }`}
                    style={{ backgroundColor: sw.value }}
                  />
                );
              })}
              <label className="flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-input bg-transparent px-2.5 text-xs font-mono text-foreground focus-within:ring-2 focus-within:ring-ring/50">
                <input
                  type="color"
                  aria-label="Custom brand and status bar color"
                  value={themeColor}
                  disabled={disabled}
                  onChange={(e) => onThemeColorChange(e.target.value)}
                  className="h-4 w-4 cursor-pointer rounded border-0 bg-transparent p-0"
                />
                <span>{themeColor.toUpperCase()}</span>
              </label>
            </div>
          </div>

          <div id="icon-section" className="space-y-2">
            <span className="block text-sm font-medium text-foreground">Launcher icon</span>
            <input
              ref={iconInputRef}
              type="file"
              accept="image/png"
              className="hidden"
              disabled={disabled}
              onChange={(e) => {
                onIconUpload(e.target.files?.[0]);
                e.target.value = '';
              }}
            />
            <div className="flex flex-wrap items-center gap-3">
              {iconDataUrl && (
                <img
                  src={iconDataUrl}
                  alt="Launcher icon preview"
                  referrerPolicy="no-referrer"
                  className="h-10 w-10 shrink-0 rounded-lg object-cover ring-1 ring-border"
                />
              )}
              <Button
                type="button"
                variant="outline"
                onClick={() => iconInputRef.current?.click()}
                disabled={disabled}
                className="h-9 gap-2 px-3.5 text-xs"
              >
                <ImagePlus aria-hidden="true" />
                {iconFile ? 'Replace PNG' : 'Upload PNG'}
              </Button>
              {(iconFile || iconError) && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={onUseAutoIcon}
                  disabled={disabled}
                  className="text-muted-foreground"
                >
                  Use auto
                </Button>
              )}
            </div>
            {iconError && (
              <p className="text-xs text-destructive" role="status">
                {iconError}
              </p>
            )}
          </div>
        </section>

        <Separator />

        <Accordion
          type="single"
          collapsible
          value={showAdvanced ? 'advanced' : ''}
          onValueChange={(value) => onShowAdvancedChange(value === 'advanced')}
        >
          <AccordionItem value="advanced" className="border-b-0">
            <AccordionTrigger className="py-2 text-sm">Advanced Android settings</AccordionTrigger>
            <AccordionContent>
              <div className="space-y-5 pt-1">
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="min-sdk">Minimum Android version</Label>
                    <Select
                      value={String(minSdkVersion)}
                      onValueChange={(value) => onMinSdkVersionChange(Number(value))}
                      disabled={disabled}
                    >
                      <SelectTrigger id="min-sdk" className="h-10 w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {MIN_SDK_OPTIONS.map((opt) => (
                          <SelectItem key={opt.value} value={String(opt.value)}>
                            {opt.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="bg-color">WebView background</Label>
                    <label className="flex h-10 cursor-pointer items-center gap-2 rounded-lg border border-input bg-transparent px-3 font-mono text-xs text-foreground focus-within:ring-2 focus-within:ring-ring/50">
                      <input
                        id="bg-color"
                        type="color"
                        value={backgroundColor}
                        disabled={disabled}
                        onChange={(e) => onBackgroundColorChange(e.target.value)}
                        className="h-5 w-5 cursor-pointer rounded border-0 bg-transparent p-0"
                      />
                      <span>{backgroundColor.toUpperCase()}</span>
                    </label>
                  </div>
                </div>

                <div className="space-y-4">
                  <div className="flex items-start justify-between gap-4">
                    <div className="space-y-1">
                      <Label htmlFor="fullscreen">Fullscreen (hide status bar)</Label>
                      <p className="text-xs leading-relaxed text-muted-foreground">
                        Hides the Android status bar so the app fills the whole screen.
                      </p>
                    </div>
                    <Switch
                      id="fullscreen"
                      checked={fullscreen}
                      onCheckedChange={onFullscreenChange}
                      disabled={disabled}
                    />
                  </div>

                  <div className="flex items-start justify-between gap-4">
                    <div className="space-y-1">
                      <Label htmlFor="cleartext-traffic">Allow HTTP network traffic</Label>
                      <p className="text-xs leading-relaxed text-muted-foreground">
                        Needed only if your app loads pages over http:// instead of https://.
                      </p>
                    </div>
                    <Switch
                      id="cleartext-traffic"
                      checked={usesCleartextTraffic}
                      onCheckedChange={onUsesCleartextTrafficChange}
                      disabled={disabled}
                    />
                  </div>
                </div>

                <fieldset className="space-y-2">
                  <legend className="text-sm font-medium text-foreground">
                    Optional device permissions
                  </legend>
                  <p className="text-xs text-muted-foreground">
                    Internet access is always included.
                  </p>
                  <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
                    {OPTIONAL_PERMISSIONS.map((perm) => (
                      <div
                        key={perm.id}
                        className="flex items-start gap-2.5 rounded-lg border border-border bg-muted/30 px-3 py-2.5"
                      >
                        <Checkbox
                          id={perm.id}
                          checked={permissions.includes(perm.id)}
                          onCheckedChange={() => onTogglePermission(perm.id)}
                          disabled={disabled}
                          className="mt-0.5"
                        />
                        <Label
                          htmlFor={perm.id}
                          className="flex-col items-start gap-0.5 font-normal"
                        >
                          <span className="text-sm font-medium text-foreground">{perm.label}</span>
                          <span className="text-xs font-normal text-muted-foreground">
                            {perm.desc}
                          </span>
                        </Label>
                      </div>
                    ))}
                  </div>
                </fieldset>
              </div>
            </AccordionContent>
          </AccordionItem>
        </Accordion>
      </CardContent>
    </Card>
  );
}
