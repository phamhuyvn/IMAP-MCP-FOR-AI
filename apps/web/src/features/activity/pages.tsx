import { useInfiniteQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { MCP_TOOL_NAMES, type AuditDto, type Page } from '@mailgateway/contracts';
import { Empty, ErrorNote, Field, Loading, PageHeader, SelectField, StatusBadge } from '@/components/common';
import { Button } from '@/components/ui/button';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { api } from '@/lib/api';
import { useDateTime, useI18n } from '@/lib/i18n';

const EVENTS = [
  ...MCP_TOOL_NAMES.map((name) => `mcp.${name}`),
  'auth.login', 'auth.login_failed', 'auth.logout', 'account.create', 'account.update', 'account.delete', 'account.test',
  'key.create', 'key.revoke', 'key.rotate', 'admin.invite', 'admin.user_update', 'admin.settings_update',
];

export function AuditList({ items, showUser = false }: { items: AuditDto[]; showUser?: boolean }) {
  const { t } = useI18n();
  const date = useDateTime();
  if (items.length === 0) return <Empty>{t('act.empty')}</Empty>;
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>{t('act.time')}</TableHead>
          {showUser && <TableHead>{t('act.user')}</TableHead>}
          <TableHead>{t('act.event')}</TableHead>
          <TableHead>{t('common.status')}</TableHead>
          <TableHead>{t('act.duration')}</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {items.map((item) => (
          <TableRow key={item.id}>
            <TableCell>{date(item.created_at)}</TableCell>
            {showUser && <TableCell>{item.actor_username ?? '—'}</TableCell>}
            <TableCell className="font-mono text-xs">{item.event}</TableCell>
            <TableCell>
              <StatusBadge tone={item.status === 'ok' ? 'muted' : 'bad'}>{t(`act.${item.status as 'ok' | 'error' | 'denied'}`)}</StatusBadge>
              {item.error_code && <span className="text-muted-foreground ml-2 text-xs">{item.error_code}</span>}
            </TableCell>
            <TableCell>{item.duration_ms === null ? '—' : `${item.duration_ms} ms`}</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

function AuditBrowser({ path, title, showUser }: { path: string; title: string; showUser: boolean }) {
  const { t } = useI18n();
  const [filter, setFilter] = useState({ event: '', status: '', from: '', to: '' });
  const query = useInfiniteQuery({
    queryKey: ['audit', path, filter],
    initialPageParam: '',
    queryFn: ({ pageParam }) => {
      const params = new URLSearchParams({ limit: '25' });
      if (filter.event) params.set('event', filter.event);
      if (filter.status) params.set('status', filter.status);
      if (filter.from) params.set('from', new Date(filter.from).toISOString());
      if (filter.to) params.set('to', new Date(filter.to).toISOString());
      if (pageParam) params.set('cursor', pageParam);
      return api<Page<AuditDto>>(`${path}?${params}`);
    },
    getNextPageParam: (page) => page.next_cursor ?? undefined,
  });
  const change = (name: keyof typeof filter) => (event: { target: { value: string } }) =>
    setFilter({ ...filter, [name]: event.target.value });
  return (
    <>
      <PageHeader title={title} />
      <div className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Field label={t('act.from')} type="datetime-local" value={filter.from} onChange={change('from')} />
        <Field label={t('act.to')} type="datetime-local" value={filter.to} onChange={change('to')} />
        <SelectField label={t('act.event')} value={filter.event} onChange={change('event')}>
          <option value="">{t('act.all')}</option>
          {EVENTS.map((event) => <option key={event} value={event}>{event}</option>)}
        </SelectField>
        <SelectField label={t('common.status')} value={filter.status} onChange={change('status')}>
          <option value="">{t('act.all')}</option>
          <option value="ok">{t('act.ok')}</option>
          <option value="error">{t('act.error')}</option>
          <option value="denied">{t('act.denied')}</option>
        </SelectField>
      </div>
      <ErrorNote error={query.error} onRetry={() => query.refetch()} />
      {query.isPending ? <Loading /> : <AuditList items={query.data?.pages.flatMap((p) => p.items) ?? []} showUser={showUser} />}
      {query.hasNextPage && (
        <Button className="mt-4" variant="outline" disabled={query.isFetchingNextPage} onClick={() => query.fetchNextPage()}>
          {t('common.loadMore')}
        </Button>
      )}
    </>
  );
}

export function ActivityPage() {
  const { t } = useI18n();
  return <AuditBrowser path="/audit" title={t('nav.activity')} showUser={false} />;
}

export function AdminLogsPage() {
  const { t } = useI18n();
  return <AuditBrowser path="/admin/audit" title={t('nav.logs')} showUser />;
}
