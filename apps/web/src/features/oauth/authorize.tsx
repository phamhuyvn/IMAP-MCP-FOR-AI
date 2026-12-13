import { useMutation, useQuery } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { Link, Navigate, useLocation } from 'react-router';
import { KEY_DEFAULT_DAYS, KEY_MAX_DAYS, type AccountDto, type OauthRequestDto, type Scope } from '@mailgateway/contracts';
import { CheckboxField, Empty, ErrorNote, Field, Loading, Notice, PageHeader } from '@/components/common';
import { Button } from '@/components/ui/button';
import { useSession } from '@/features/auth/session';
import { api } from '@/lib/api';
import { useI18n } from '@/lib/i18n';

/** OAuth consent: the user picks which mailboxes and rights the connecting application gets. */
export function AuthorizePage() {
  const session = useSession();
  const location = useLocation();
  if (session.isPending) return <Loading />;
  if (!session.data) return <Navigate to="/login" replace state={{ from: location.pathname + location.search }} />;
  return <Consent search={location.search} />;
}

function Consent({ search }: { search: string }) {
  const { t } = useI18n();
  const request = Object.fromEntries(new URLSearchParams(search));
  const info = useQuery({
    queryKey: ['oauth', search],
    queryFn: () => api<OauthRequestDto>(`/oauth/request${search}`),
    retry: false,
  });
  const accounts = useQuery({ queryKey: ['accounts'], queryFn: () => api<{ items: AccountDto[] }>('/accounts') });
  const [selected, setSelected] = useState<string[]>([]);
  const [denied, setDenied] = useState<Scope[]>([]);
  const decide = useMutation({
    mutationFn: (body: object) => api<{ redirect_url: string }>('/oauth/consent', 'POST', body),
    onSuccess: ({ redirect_url }) => window.location.assign(redirect_url),
  });
  const scopes = info.data?.scopes.filter((scope) => !denied.includes(scope)) ?? [];
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const days = Number(new FormData(event.currentTarget).get('days'));
    decide.mutate({ approve: true, request, account_ids: selected, scopes, expires_in_days: days });
  };

  return (
    <main className="mx-auto grid w-full max-w-lg gap-4 p-4">
      <PageHeader title={t('oauth.title')} />
      <ErrorNote error={info.error ?? accounts.error} />
      {(info.isPending || accounts.isPending) && <Loading />}
      {info.data && accounts.data && (
        <form className="grid gap-4" onSubmit={submit}>
          <Notice>
            <strong className="break-words">{info.data.client_name}</strong> {t('oauth.asks')}{' '}
            <strong className="break-all">{info.data.redirect_host}</strong>
          </Notice>
          {accounts.data.items.length === 0 ? (
            <Empty>
              <p className="mb-3">{t('key.needAccount')}</p>
              <Button asChild><Link to="/accounts/new">{t('acc.add')}</Link></Button>
            </Empty>
          ) : (
            <fieldset className="grid gap-2 rounded-lg border p-4">
              <legend className="px-1 text-sm font-medium">{t('key.accounts')}</legend>
              {accounts.data.items.map((account) => (
                <CheckboxField
                  key={account.id}
                  label={`${account.display_name} (${account.host})`}
                  checked={selected.includes(account.id)}
                  onChange={(e) =>
                    setSelected(e.target.checked ? [...selected, account.id] : selected.filter((id) => id !== account.id))
                  }
                />
              ))}
            </fieldset>
          )}
          <fieldset className="grid gap-2 rounded-lg border p-4">
            <legend className="px-1 text-sm font-medium">{t('key.scopes')}</legend>
            {info.data.scopes.map((scope) => (
              <CheckboxField
                key={scope}
                label={<><code className="mr-2 text-xs">{scope}</code>{t(`scope.${scope}`)}</>}
                checked={!denied.includes(scope)}
                onChange={(e) => setDenied(e.target.checked ? denied.filter((s) => s !== scope) : [...denied, scope])}
              />
            ))}
          </fieldset>
          <Field label={t('key.expiresDays')} name="days" type="number" min={1} max={KEY_MAX_DAYS} defaultValue={KEY_DEFAULT_DAYS} required />
          <Notice>{t('con.privacy')}</Notice>
          <ErrorNote error={decide.error} />
          <div className="flex gap-2">
            <Button disabled={decide.isPending || !selected.length || !scopes.length}>{t('oauth.allow')}</Button>
            <Button type="button" variant="outline" disabled={decide.isPending} onClick={() => decide.mutate({ approve: false, request })}>
              {t('oauth.deny')}
            </Button>
          </div>
        </form>
      )}
    </main>
  );
}
