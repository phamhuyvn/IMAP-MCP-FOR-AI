import { useId, useState, type ComponentProps, type ReactNode } from 'react';
import { Check, Copy, Download } from 'lucide-react';
import { Dialog } from 'radix-ui';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useErrorText, useI18n } from '@/lib/i18n';
import { cn } from '@/lib/utils';

export function PageHeader({ title, actions }: { title: string; actions?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
      <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
      <div className="flex flex-wrap gap-2">{actions}</div>
    </div>
  );
}

export function Loading() {
  const { t } = useI18n();
  return (
    <p role="status" className="text-muted-foreground py-6">
      {t('common.loading')}
    </p>
  );
}

export function ErrorNote({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  const text = useErrorText();
  const { t } = useI18n();
  if (!error) return null;
  return (
    <Alert variant="destructive" role="alert" className="my-3">
      <AlertDescription className="flex flex-wrap items-center gap-3">
        <span>{text(error)}</span>
        {onRetry && (
          <Button size="sm" variant="outline" onClick={onRetry}>
            {t('common.retry')}
          </Button>
        )}
      </AlertDescription>
    </Alert>
  );
}

export function Notice({ children }: { children: ReactNode }) {
  return (
    <Alert role="status" className="my-3">
      <AlertDescription>{children}</AlertDescription>
    </Alert>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="text-muted-foreground rounded-lg border border-dashed p-8 text-center">{children}</div>;
}

export function Field({ label, hint, className, ...props }: ComponentProps<typeof Input> & { label: string; hint?: string }) {
  const id = useId();
  return (
    <div className={cn('grid content-start gap-1.5', className)}>
      <Label htmlFor={id}>{label}</Label>
      <Input id={id} aria-describedby={hint ? `${id}-hint` : undefined} {...props} />
      {hint && (
        <p id={`${id}-hint`} className="text-muted-foreground text-xs">
          {hint}
        </p>
      )}
    </div>
  );
}

export function SelectField({ label, children, ...props }: ComponentProps<'select'> & { label: string }) {
  const id = useId();
  return (
    <div className="grid gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      <select
        id={id}
        className="border-input bg-background focus-visible:ring-ring/50 h-9 rounded-md border px-3 text-sm outline-none focus-visible:ring-[3px]"
        {...props}
      >
        {children}
      </select>
    </div>
  );
}

export function CheckboxField({ label, ...props }: Omit<ComponentProps<'input'>, 'type'> & { label: ReactNode }) {
  return (
    <label className="flex items-start gap-2 text-sm">
      <input type="checkbox" className="accent-primary mt-0.5 size-4 shrink-0" {...props} />
      <span>{label}</span>
    </label>
  );
}

export function StatusBadge({ tone, children }: { tone: 'good' | 'bad' | 'muted'; children: ReactNode }) {
  return <Badge variant={tone === 'good' ? 'default' : tone === 'bad' ? 'destructive' : 'secondary'}>{children}</Badge>;
}

export function CopyButton({ value, label }: { value: string; label?: string }) {
  const { t } = useI18n();
  const [copied, setCopied] = useState(false);
  return (
    <Button
      type="button"
      size="sm"
      variant="outline"
      aria-label={label ? `${t('common.copy')} ${label}` : undefined}
      onClick={async () => {
        await navigator.clipboard.writeText(value);
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
      }}
    >
      {copied ? <Check aria-hidden /> : <Copy aria-hidden />}
      {copied ? t('common.copied') : t('common.copy')}
    </Button>
  );
}

export function CodeBlock({ title, value, filename, wrap }: { title: string; value: string; filename?: string; wrap?: boolean }) {
  const { t } = useI18n();
  return (
    <section className="grid min-w-0 gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="min-w-0 text-sm font-medium break-words">{title}</h3>
        <div className="flex gap-2">
          {filename && (
            <Button size="sm" variant="outline" asChild>
              <a download={filename} href={`data:text/plain;charset=utf-8,${encodeURIComponent(value)}`}>
                <Download aria-hidden />
                {t('common.download')}
              </a>
            </Button>
          )}
          <CopyButton value={value} label={title} />
        </div>
      </div>
      <pre tabIndex={0} aria-label={title} className={cn('bg-muted overflow-x-auto rounded-md p-3 text-xs', wrap && 'break-all whitespace-pre-wrap')}>
        <code>{value}</code>
      </pre>
    </section>
  );
}

/** Destructive or irreversible actions always ask first, in an accessible modal. */
export function ConfirmButton({
  message,
  onConfirm,
  children,
  ...props
}: ComponentProps<typeof Button> & { message: string; onConfirm: () => void }) {
  const { t } = useI18n();
  return (
    <Dialog.Root>
      <Dialog.Trigger asChild>
        <Button type="button" {...props}>
          {children}
        </Button>
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-black/50" />
        <Dialog.Content className="bg-card fixed top-1/2 left-1/2 z-50 w-[min(28rem,calc(100vw-2rem))] -translate-x-1/2 -translate-y-1/2 rounded-lg border p-6 shadow-lg">
          <Dialog.Title className="font-semibold">{t('common.confirm')}</Dialog.Title>
          <Dialog.Description className="text-muted-foreground my-3 text-sm">{message}</Dialog.Description>
          <div className="flex justify-end gap-2">
            <Dialog.Close asChild>
              <Button variant="outline">{t('common.cancel')}</Button>
            </Dialog.Close>
            <Dialog.Close asChild>
              <Button onClick={onConfirm}>{t('common.confirm')}</Button>
            </Dialog.Close>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
