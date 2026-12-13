import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import type { AccountDto, AuditDto, KeyDto, Page } from '@mailgateway/contracts';
import { ErrorNote, Loading, PageHeader } from '@/components/common';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { AuditList } from '@/features/activity/pages';
import { api } from '@/lib/api';
import { useI18n } from '@/lib/i18n';

/** Says what is missing between a new user and a working client; disappears once a client has connected. */
function NextStep({ accounts, keys }: { accounts: AccountDto[] | undefined; keys: KeyDto[] | undefined }) {
  const { t } = useI18n();
  if (!accounts || !keys || keys.some((k) => k.status === 'active' && k.last_used_at)) return null;
  const [text, to, action] = accounts.some((a) => a.enabled)
    ? ([t('dash.nextConnect'), '/connect', t('dash.connect')] as const)
    : ([t('dash.nextMail'), '/accounts/new', t('dash.addMail')] as const);
  return (
    <div className="border-primary bg-card mb-6 flex flex-wrap items-center justify-between gap-3 rounded-lg border p-4">
      <p className="text-sm">{text}</p>
      <Button asChild size="sm"><Link to={to}>{action}</Link></Button>
    </div>
  );
}

export function DashboardPage() {
  const { t } = useI18n();
  const accounts = useQuery({ queryKey: ['accounts'], queryFn: () => api<{ items: AccountDto[] }>('/accounts') });
  const keys = useQuery({ queryKey: ['keys'], queryFn: () => api<{ items: KeyDto[] }>('/keys') });
  const audit = useQuery({ queryKey: ['audit', 'recent'], queryFn: () => api<Page<AuditDto>>('/audit?limit=8') });
  const stat = (label: string, value: number | undefined) => (
    <Card>
      <CardHeader><CardTitle className="text-muted-foreground text-sm font-normal">{label}</CardTitle></CardHeader>
      <CardContent className="text-3xl font-semibold" data-testid={label}>{value ?? '—'}</CardContent>
    </Card>
  );
  return (
    <>
      <PageHeader
        title={t('nav.dashboard')}
        actions={
          <>
            <Button asChild><Link to="/accounts/new">{t('dash.addMail')}</Link></Button>
            <Button asChild variant="outline"><Link to="/connect">{t('dash.connect')}</Link></Button>
          </>
        }
      />
      <ErrorNote error={accounts.error ?? keys.error} onRetry={() => { void accounts.refetch(); void keys.refetch(); }} />
      <NextStep accounts={accounts.data?.items} keys={keys.data?.items} />
      <div className="mb-6 grid gap-4 sm:grid-cols-2">
        {stat(t('dash.activeAccounts'), accounts.data?.items.filter((a) => a.enabled).length)}
        {stat(t('dash.activeKeys'), keys.data?.items.filter((k) => k.status === 'active').length)}
      </div>
      <h2 className="mb-2 font-semibold">{t('dash.recent')}</h2>
      <ErrorNote error={audit.error} onRetry={() => audit.refetch()} />
      {audit.isPending ? <Loading /> : <AuditList items={audit.data?.items ?? []} />}
    </>
  );
}
