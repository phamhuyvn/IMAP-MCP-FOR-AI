import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import type { AccountDto, CreatedKeyDto, InstallClient, KeyDto } from '@mailgateway/contracts';
import { ConfirmButton, Empty, ErrorNote, Loading, Notice, StatusBadge } from '@/components/common';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { api } from '@/lib/api';
import { useDateTime, useI18n } from '@/lib/i18n';
import { Choice, InstallSteps } from './installer';

/** A rotated key lives only in component state and disappears when the panel is closed. */
function Rotated({ created, onDone }: { created: CreatedKeyDto; onDone: () => void }) {
  const { t } = useI18n();
  const [client, setClient] = useState<InstallClient>('claude_code');
  return (
    <div className="border-primary grid min-w-0 gap-4 rounded-lg border p-4">
      <Notice>{t('key.onceHint')}</Notice>
      <Choice
        label={t('key.rotatedFor')}
        value={client}
        onChange={setClient}
        options={[['claude_code', 'Claude Code'], ['codex', 'Codex']]}
      />
      <InstallSteps created={created} client={client} />
      <Button className="justify-self-start" onClick={onDone}>{t('key.done')}</Button>
    </div>
  );
}

/** Every client that can read mail for this user, with the way to cut it off. */
export function Connected({ accounts, onEnded }: { accounts: AccountDto[]; onEnded: (keyId: string) => void }) {
  const { t } = useI18n();
  const date = useDateTime();
  const queryClient = useQueryClient();
  const [rotated, setRotated] = useState<CreatedKeyDto | null>(null);
  const keys = useQuery({ queryKey: ['keys'], queryFn: () => api<{ items: KeyDto[] }>('/keys') });
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['keys'] });
  const revoke = useMutation({
    mutationFn: (id: string) => api(`/keys/${id}/revoke`, 'POST', {}),
    onSuccess: (_, id) => onEnded(id),
    onSettled: refresh,
  });
  const rotate = useMutation({
    mutationFn: (id: string) => api<CreatedKeyDto>(`/keys/${id}/rotate`, 'POST', {}),
    gcTime: 0,
    onSuccess: (created, id) => {
      onEnded(id);
      setRotated(created);
      rotate.reset();
    },
    onSettled: refresh,
  });
  const accountName = (id: string) => accounts.find((a) => a.id === id)?.display_name ?? id.slice(0, 8);

  return (
    <section className="mt-10 grid gap-4" aria-labelledby="connected-title">
      <h2 id="connected-title" className="text-lg font-semibold">{t('con.list')}</h2>
      <ErrorNote error={keys.error ?? revoke.error ?? rotate.error} onRetry={() => keys.refetch()} />
      {rotated && <Rotated created={rotated} onDone={() => setRotated(null)} />}
      {keys.isPending && <Loading />}
      {keys.data?.items.length === 0 && <Empty>{t('key.empty')}</Empty>}
      {keys.data?.items.map((key) => (
        <Card key={key.id} data-testid="key-card">
          <CardContent className="grid gap-2 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-base font-semibold break-words">{key.name}</h3>
              <StatusBadge tone={key.status === 'active' ? 'good' : 'muted'}>{t(`key.${key.status}`)}</StatusBadge>
            </div>
            <p className="text-muted-foreground font-mono text-xs">{key.kind === 'oauth' ? 'OAuth' : `${key.prefix}…`}</p>
            <p>{t('key.accounts')}: {key.account_ids.map(accountName).join(', ') || '—'}</p>
            <p className="break-words">{t('key.scopes')}: {key.scopes.join(', ')}</p>
            <p className="text-muted-foreground">
              {t('key.expires')}: {date(key.expires_at)} · {t('key.lastUsed')}: {date(key.last_used_at) ?? t('common.never')}
            </p>
            {key.status !== 'revoked' && (
              <div className="flex gap-2">
                {key.kind === 'api_key' && (
                  <ConfirmButton size="sm" variant="outline" message={t('key.rotateConfirm')} onConfirm={() => rotate.mutate(key.id)}>
                    {t('key.rotate')}
                  </ConfirmButton>
                )}
                <ConfirmButton size="sm" variant="destructive" message={t('key.revokeConfirm')} onConfirm={() => revoke.mutate(key.id)}>
                  {t('key.revoke')}
                </ConfirmButton>
              </div>
            )}
          </CardContent>
        </Card>
      ))}
    </section>
  );
}
