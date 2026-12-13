import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, LoaderCircle } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import {
  KEY_DEFAULT_DAYS,
  KEY_MAX_DAYS,
  SCOPES,
  type CreatedKeyDto,
  type InstallClient,
  type KeyDto,
  type Scope,
} from '@mailgateway/contracts';
import { CheckboxField, CodeBlock, ErrorNote, Field } from '@/components/common';
import { Button } from '@/components/ui/button';
import { api } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import { cn } from '@/lib/utils';

const POLL_MS = 4000;
export const CLIENT_NAMES: Record<InstallClient, string> = { claude_code: 'Claude Code', codex: 'Codex' };

export function Choice<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: ReadonlyArray<readonly [T, string]>;
  onChange: (next: T) => void;
}) {
  return (
    <div role="radiogroup" aria-label={label} className="bg-muted flex w-fit max-w-full flex-wrap gap-1 rounded-lg p-1">
      {options.map(([option, text]) => (
        <label
          key={option}
          className={cn(
            'has-focus-visible:ring-ring cursor-pointer rounded-md px-3 py-1.5 text-sm has-focus-visible:ring-2',
            value === option ? 'bg-card font-medium shadow-sm' : 'text-muted-foreground',
          )}
        >
          <input type="radio" className="sr-only" name={label} checked={value === option} onChange={() => onChange(option)} />
          {text}
        </label>
      ))}
    </div>
  );
}

/** Watches the key list until `isConnected` matches, so the user sees that the client really reached the gateway. */
export function ConnectionStatus({ isConnected }: { isConnected: (key: KeyDto) => boolean }) {
  const { t } = useI18n();
  const keys = useQuery({
    queryKey: ['keys'],
    queryFn: () => api<{ items: KeyDto[] }>('/keys'),
    refetchInterval: (query) => (query.state.data?.items.some(isConnected) ? false : POLL_MS),
  });
  const connected = keys.data?.items.some(isConnected) ?? false;
  return (
    <p role="status" className={cn('flex items-start gap-2 text-sm', connected ? 'font-medium' : 'text-muted-foreground')}>
      {connected ? (
        <CheckCircle2 className="size-5 shrink-0 text-green-700 dark:text-green-400" aria-hidden />
      ) : (
        <LoaderCircle className="size-5 shrink-0 motion-safe:animate-spin" aria-hidden />
      )}
      {connected ? t('con.connected') : t('con.waiting')}
    </p>
  );
}

/** The token exists only in component state: copy it, run one command, paste it at the prompt. */
export function InstallSteps({ created, client }: { created: CreatedKeyDto; client: InstallClient }) {
  const { t } = useI18n();
  const [shell, setShell] = useState<'bash' | 'powershell'>(() => (/Windows/.test(navigator.userAgent) ? 'powershell' : 'bash'));
  return (
    <div className="grid min-w-0 gap-4">
      <Choice
        label={t('con.os')}
        value={shell}
        onChange={setShell}
        options={[['bash', 'macOS / Linux'], ['powershell', 'Windows']]}
      />
      <p className="text-sm">{t('con.runCommand', { client: CLIENT_NAMES[client] })}</p>
      <CodeBlock title={t('con.command')} value={created.config.install[client][shell]} wrap />
      <p className="text-sm">{t('con.pasteToken')}</p>
      <CodeBlock title="MCP token" value={created.token} wrap />
      <p className="text-muted-foreground text-sm">{t(client === 'codex' ? 'con.codexNote' : 'con.claudeNote')}</p>
      <ConnectionStatus isConnected={(key) => key.id === created.id && key.last_used_at !== null} />
    </div>
  );
}

/** One click creates a read-only key with every scope; the folded section narrows it. */
export function CreateToken({
  client,
  accountIds,
  onCreated,
}: {
  client: InstallClient;
  accountIds: string[];
  onCreated: (created: CreatedKeyDto) => void;
}) {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const [name, setName] = useState<string | null>(null);
  const [scopes, setScopes] = useState<Scope[]>([...SCOPES]);
  const [days, setDays] = useState(String(KEY_DEFAULT_DAYS));
  const create = useMutation({
    mutationFn: (body: object) => api<CreatedKeyDto>('/keys', 'POST', body),
    gcTime: 0,
    onSuccess: (created) => {
      onCreated(created);
      create.reset();
      void queryClient.invalidateQueries({ queryKey: ['keys'] });
    },
  });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    create.mutate({ name: name ?? CLIENT_NAMES[client], account_ids: accountIds, scopes, expires_in_days: Number(days) });
  };
  return (
    <form className="grid min-w-0 justify-items-start gap-3" onSubmit={submit}>
      <details className="w-full rounded-lg border p-4">
        <summary className="cursor-pointer text-sm font-medium">{t('con.options')}</summary>
        <div className="mt-4 grid gap-4">
          <Field label={t('key.name')} maxLength={100} required value={name ?? CLIENT_NAMES[client]} onChange={(e) => setName(e.target.value)} />
          <fieldset className="grid gap-2">
            <legend className="mb-2 text-sm font-medium">{t('key.scopes')}</legend>
            {SCOPES.map((scope) => (
              <CheckboxField
                key={scope}
                label={<><code className="mr-2 text-xs">{scope}</code>{t(`scope.${scope}`)}</>}
                checked={scopes.includes(scope)}
                onChange={(e) => setScopes(e.target.checked ? [...scopes, scope] : scopes.filter((x) => x !== scope))}
              />
            ))}
          </fieldset>
          <Field label={t('key.expiresDays')} type="number" min={1} max={KEY_MAX_DAYS} required value={days} onChange={(e) => setDays(e.target.value)} />
        </div>
      </details>
      <ErrorNote error={create.error} />
      <Button disabled={create.isPending || !accountIds.length || !scopes.length}>{t('con.createToken')}</Button>
    </form>
  );
}
