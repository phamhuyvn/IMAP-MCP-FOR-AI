import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, LoaderCircle } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import {
  KEY_DEFAULT_DAYS,
  SCOPES,
  type CreatedKeyDto,
  type InstallClient,
  type KeyDto,
} from '@mailgateway/contracts';
import { CodeBlock, ErrorNote } from '@/components/common';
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

/** One click creates a key with every read scope; finer control stays on the key form. */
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
  const create = useMutation({
    mutationFn: () =>
      api<CreatedKeyDto>('/keys', 'POST', {
        name: CLIENT_NAMES[client],
        account_ids: accountIds,
        scopes: [...SCOPES],
        expires_in_days: KEY_DEFAULT_DAYS,
      }),
    gcTime: 0,
    onSuccess: (created) => {
      onCreated(created);
      create.reset();
      void queryClient.invalidateQueries({ queryKey: ['keys'] });
    },
  });
  return (
    <div className="grid justify-items-start gap-2">
      <p className="text-muted-foreground text-sm">{t('con.tokenDefaults', { days: KEY_DEFAULT_DAYS })}</p>
      <ErrorNote error={create.error} />
      <Button disabled={create.isPending || !accountIds.length} onClick={() => create.mutate()}>
        {t('con.createToken')}
      </Button>
      <Link className="text-primary text-sm underline" to="/mcp-keys/new">{t('con.custom')}</Link>
    </div>
  );
}
