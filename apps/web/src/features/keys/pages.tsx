import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router';
import { KEY_DEFAULT_DAYS, KEY_MAX_DAYS, SCOPES, type AccountDto, type CreatedKeyDto, type InstallClient, type KeyDto, type Scope } from '@mailgateway/contracts';
import { CheckboxField, ConfirmButton, Empty, ErrorNote, Field, Loading, Notice, PageHeader, StatusBadge } from '@/components/common';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Choice, InstallSteps } from '@/features/connect/installer';
import { Snippets } from '@/features/connect/snippets';
import { api } from '@/lib/api';
import { useDateTime, useI18n } from '@/lib/i18n';

/** The raw key lives only in component state and disappears when the panel is closed. */
function NewKeyPanel({ created, onDone }: { created: CreatedKeyDto; onDone: () => void }) {
  const { t } = useI18n();
  const [client, setClient] = useState<InstallClient>('claude_code');
  return (
    <section className="grid min-w-0 gap-4" aria-labelledby="new-key-title">
      <h2 id="new-key-title" className="text-lg font-semibold">{t('key.onceTitle')}</h2>
      <Notice>{t('key.onceHint')}</Notice>
      <Choice
        label={t('con.pickClient')}
        value={client}
        onChange={setClient}
        options={[['claude_code', 'Claude Code'], ['codex', 'Codex']]}
      />
      <InstallSteps created={created} client={client} />
      <details className="rounded-lg border p-4">
        <summary className="cursor-pointer text-sm font-medium">{t('con.manual')}</summary>
        <div className="mt-4"><Snippets config={created.config} /></div>
      </details>
      <Button className="justify-self-start" onClick={onDone}>{t('key.done')}</Button>
    </section>
  );
}

export function KeysPage() {
  const { t } = useI18n();
  const date = useDateTime();
  const queryClient = useQueryClient();
  const [rotated, setRotated] = useState<CreatedKeyDto | null>(null);
  const keys = useQuery({ queryKey: ['keys'], queryFn: () => api<{ items: KeyDto[] }>('/keys') });
  const accounts = useQuery({ queryKey: ['accounts'], queryFn: () => api<{ items: AccountDto[] }>('/accounts') });
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['keys'] });
  const revoke = useMutation({ mutationFn: (id: string) => api(`/keys/${id}/revoke`, 'POST', {}), onSettled: refresh });
  const rotate = useMutation({
    mutationFn: (id: string) => api<CreatedKeyDto>(`/keys/${id}/rotate`, 'POST', {}),
    gcTime: 0,
    onSuccess: (created) => { setRotated(created); rotate.reset(); },
    onSettled: refresh,
  });
  const accountName = (id: string) => accounts.data?.items.find((a) => a.id === id)?.display_name ?? id.slice(0, 8);

  if (rotated) return <NewKeyPanel created={rotated} onDone={() => setRotated(null)} />;
  return (
    <>
      <PageHeader title={t('nav.keys')} actions={<Button asChild><Link to="/mcp-keys/new">{t('key.new')}</Link></Button>} />
      <ErrorNote error={keys.error ?? revoke.error ?? rotate.error} onRetry={() => keys.refetch()} />
      {keys.isPending && <Loading />}
      {keys.data?.items.length === 0 && <Empty>{t('key.empty')}</Empty>}
      <div className="grid gap-4">
        {keys.data?.items.map((key) => (
          <Card key={key.id} data-testid="key-card">
            <CardContent className="grid gap-2 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-base font-semibold break-words">{key.name}</h2>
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
      </div>
    </>
  );
}

export function NewKeyPage() {
  const { t } = useI18n();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const accounts = useQuery({ queryKey: ['accounts'], queryFn: () => api<{ items: AccountDto[] }>('/accounts') });
  const [selected, setSelected] = useState<string[]>([]);
  const [scopes, setScopes] = useState<Scope[]>([...SCOPES]);
  const [created, setCreated] = useState<CreatedKeyDto | null>(null);
  const create = useMutation({
    mutationFn: (body: object) => api<CreatedKeyDto>('/keys', 'POST', body),
    gcTime: 0,
    onSuccess: (result) => {
      setCreated(result);
      create.reset();
      void queryClient.invalidateQueries({ queryKey: ['keys'] });
    },
  });
  const toggle = <T,>(list: T[], item: T, on: boolean) => (on ? [...list, item] : list.filter((x) => x !== item));
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    create.mutate({ name: form.get('name'), account_ids: selected, scopes, expires_in_days: Number(form.get('days')) });
  };

  if (created) return <NewKeyPanel created={created} onDone={() => navigate('/mcp-keys')} />;
  return (
    <>
      <PageHeader title={t('key.new')} />
      <ErrorNote error={accounts.error} onRetry={() => accounts.refetch()} />
      {accounts.isPending && <Loading />}
      {accounts.data?.items.length === 0 ? (
        <Empty>
          <p className="mb-3">{t('key.needAccount')}</p>
          <Button asChild><Link to="/accounts/new">{t('acc.add')}</Link></Button>
        </Empty>
      ) : (
        <form className="grid gap-4" onSubmit={submit}>
          <Field label={t('key.name')} name="name" maxLength={100} required />
          <fieldset className="grid gap-2 rounded-lg border p-4">
            <legend className="px-1 text-sm font-medium">{t('key.accounts')}</legend>
            {accounts.data?.items.map((account) => (
              <CheckboxField
                key={account.id}
                label={`${account.display_name} (${account.host})`}
                checked={selected.includes(account.id)}
                onChange={(e) => setSelected(toggle(selected, account.id, e.target.checked))}
              />
            ))}
          </fieldset>
          <fieldset className="grid gap-2 rounded-lg border p-4">
            <legend className="px-1 text-sm font-medium">{t('key.scopes')}</legend>
            {SCOPES.map((scope) => (
              <CheckboxField
                key={scope}
                label={<><code className="mr-2 text-xs">{scope}</code>{t(`scope.${scope}`)}</>}
                checked={scopes.includes(scope)}
                onChange={(e) => setScopes(toggle(scopes, scope, e.target.checked))}
              />
            ))}
          </fieldset>
          <Field label={t('key.expiresDays')} name="days" type="number" min={1} max={KEY_MAX_DAYS} defaultValue={KEY_DEFAULT_DAYS} required />
          <Notice>{t('con.privacy')}</Notice>
          <ErrorNote error={create.error} />
          <Button className="justify-self-start" disabled={create.isPending || !selected.length || !scopes.length}>{t('key.new')}</Button>
        </form>
      )}
    </>
  );
}
