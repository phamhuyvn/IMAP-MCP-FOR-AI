import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { FormEvent } from 'react';
import type { SettingsDto } from '@mailgateway/contracts';
import { CodeBlock, ErrorNote, Field, Loading, Notice, PageHeader } from '@/components/common';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { api } from '@/lib/api';
import { useI18n } from '@/lib/i18n';

const list = (value: FormDataEntryValue | null) => String(value ?? '').split(/[\s,]+/).filter(Boolean);

export function SettingsPage() {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const settings = useQuery({ queryKey: ['settings'], queryFn: () => api<SettingsDto>('/admin/settings') });
  const save = useMutation({
    mutationFn: (body: object) => api<SettingsDto>('/admin/settings', 'PATCH', body),
    onSuccess: (data) => queryClient.setQueryData(['settings'], data),
  });
  if (settings.isPending) return <Loading />;
  if (settings.isError) return <ErrorNote error={settings.error} onRetry={() => settings.refetch()} />;
  const data = settings.data;
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    save.mutate({
      allowed_imap_hosts: list(form.get('hosts')),
      allowed_imap_ports: list(form.get('ports')).map(Number),
      default_quota_accounts: Number(form.get('accounts')),
      default_quota_keys: Number(form.get('keys')),
      key_requests_per_minute: Number(form.get('rpm')),
      audit_retention_days: Number(form.get('retention')),
    });
  };
  const number = (label: string, name: string, value: number, min: number, max: number) => (
    <Field label={label} name={name} type="number" min={min} max={max} defaultValue={value} required />
  );
  return (
    <>
      <PageHeader title={t('nav.settings')} />
      <form className="grid max-w-2xl gap-4" onSubmit={submit}>
        <div className="grid gap-1.5">
          <Label htmlFor="hosts">{t('adm.hosts')}</Label>
          <Textarea id="hosts" name="hosts" rows={5} defaultValue={data.allowed_imap_hosts.join('\n')} />
        </div>
        <Field label={t('adm.ports')} name="ports" defaultValue={data.allowed_imap_ports.join(', ')} required />
        <div className="grid gap-4 sm:grid-cols-2">
          {number(t('adm.quotaAccounts'), 'accounts', data.default_quota_accounts, 0, 50)}
          {number(t('adm.quotaKeys'), 'keys', data.default_quota_keys, 0, 100)}
          {number(t('adm.rpm'), 'rpm', data.key_requests_per_minute, 1, 600)}
          {number(t('adm.retention'), 'retention', data.audit_retention_days, 1, 365)}
        </div>
        <CodeBlock title={t('adm.baseUrl')} value={data.public_base_url} />
        <ErrorNote error={save.error} />
        {save.isSuccess && <Notice>{t('common.saved')}</Notice>}
        <Button className="justify-self-start" disabled={save.isPending}>{t('common.save')}</Button>
      </form>
    </>
  );
}
