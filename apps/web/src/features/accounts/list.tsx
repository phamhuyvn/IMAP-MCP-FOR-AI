import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router';
import type { AccountDto, TestResultDto } from '@mailgateway/contracts';
import { ConfirmButton, Empty, ErrorNote, Loading, PageHeader, StatusBadge } from '@/components/common';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { api } from '@/lib/api';
import { useDateTime, useI18n } from '@/lib/i18n';
import { TestOutcome } from './form';

const mask = (username: string) => {
  const [local = '', domain] = username.split('@');
  return `${local.slice(0, 2)}***${domain ? `@${domain}` : ''}`;
};

function AccountCard({ account }: { account: AccountDto }) {
  const { t } = useI18n();
  const date = useDateTime();
  const queryClient = useQueryClient();
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['accounts'] });
  const test = useMutation({
    mutationFn: () => api<TestResultDto>(`/accounts/${account.id}/test`, 'POST', {}),
    onSettled: refresh,
  });
  const toggle = useMutation({
    mutationFn: () => api(`/accounts/${account.id}`, 'PATCH', { enabled: !account.enabled }),
    onSettled: refresh,
  });
  const remove = useMutation({ mutationFn: () => api(`/accounts/${account.id}`, 'DELETE'), onSettled: refresh });
  return (
    <Card>
      <CardContent className="grid gap-3">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <h2 className="font-semibold break-words">{account.display_name}</h2>
            <p className="text-muted-foreground text-sm break-all">
              {mask(account.username)} · {account.host}:{account.port}
            </p>
          </div>
          <div className="flex gap-2">
            <StatusBadge tone={account.enabled ? 'good' : 'muted'}>{t(account.enabled ? 'acc.enabled' : 'acc.disabled')}</StatusBadge>
            {account.last_test_status && account.last_test_status !== 'ok' && <StatusBadge tone="bad">{account.last_test_status}</StatusBadge>}
          </div>
        </div>
        <p className="text-muted-foreground text-xs">
          {t('acc.lastTest')}: {date(account.last_test_at) ?? t('common.never')} {account.last_test_status === 'ok' && '· OK'}
        </p>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" asChild><Link to={`/accounts/${account.id}`}>{t('common.edit')}</Link></Button>
          <Button size="sm" variant="outline" disabled={test.isPending} onClick={() => test.mutate()}>{t('acc.test')}</Button>
          <Button size="sm" variant="outline" disabled={toggle.isPending} onClick={() => toggle.mutate()}>
            {t(account.enabled ? 'acc.disable' : 'acc.enable')}
          </Button>
          <ConfirmButton size="sm" variant="destructive" message={t('acc.deleteConfirm')} onConfirm={() => remove.mutate()}>
            {t('common.delete')}
          </ConfirmButton>
        </div>
        <TestOutcome result={test.data} error={test.error ?? toggle.error ?? remove.error} />
      </CardContent>
    </Card>
  );
}

export function AccountsPage() {
  const { t } = useI18n();
  const accounts = useQuery({ queryKey: ['accounts'], queryFn: () => api<{ items: AccountDto[] }>('/accounts') });
  return (
    <>
      <PageHeader title={t('nav.accounts')} actions={<Button asChild><Link to="/accounts/new">{t('acc.add')}</Link></Button>} />
      <ErrorNote error={accounts.error} onRetry={() => accounts.refetch()} />
      {accounts.isPending && <Loading />}
      {accounts.data?.items.length === 0 && <Empty>{t('acc.empty')}</Empty>}
      <div className="grid gap-4">
        {accounts.data?.items.map((account) => <AccountCard key={account.id} account={account} />)}
      </div>
    </>
  );
}
