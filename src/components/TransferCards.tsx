import { CloudUpload, Mail, Usb } from 'lucide-react';
import { Card } from '@/components/ui/card';

const TRANSFER_METHODS = [
  {
    key: 'usb',
    title: 'USB cable',
    icon: Usb,
    text: (
      <>
        Connect your phone to the PC, unlock the phone, choose{' '}
        <span className="font-medium text-foreground">File transfer</span> if prompted, and copy the
        APK into your phone&apos;s <span className="font-medium text-foreground">Download</span>{' '}
        folder.
      </>
    ),
  },
  {
    key: 'cloud',
    title: 'Google Drive or cloud storage',
    icon: CloudUpload,
    text: (
      <>
        Upload the APK to Google Drive, OneDrive, Dropbox, or another cloud folder. Open that folder
        on your phone and download the file.
      </>
    ),
  },
  {
    key: 'email',
    title: 'Email',
    icon: Mail,
    text: (
      <>
        Email the APK to yourself as an attachment, open that email on your phone, and download the
        attachment.
      </>
    ),
  },
];

export function TransferCards() {
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
      {TRANSFER_METHODS.map((method) => {
        const Icon = method.icon;
        return (
          <Card key={method.key} size="sm" className="gap-2 bg-muted/50 p-3 ring-border">
            <div className="flex items-center gap-2">
              <Icon className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
              <h4 className="text-xs font-semibold text-foreground">{method.title}</h4>
            </div>
            <p className="text-xs leading-relaxed text-muted-foreground">{method.text}</p>
          </Card>
        );
      })}
    </div>
  );
}
