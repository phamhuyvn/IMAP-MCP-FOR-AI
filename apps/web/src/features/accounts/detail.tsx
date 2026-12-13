import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useParams } from 'react-router';
import type { AccountDto, FolderDto } from '@mailgateway/contracts';
import { CheckboxField, ErrorNote, Loading, Notice, PageHeader } from '@/components/common';
import { Button } from '@/components/ui/button';
import { api } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import { AccountFields, toValues } from './form';

function EditForm({ account }: { account: AccountDto }) {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const [value, setValue] = useState(() => toValues(account));
  const [confirmed, setConfirmed] = useState(false);
  const [folders, setFolders] = useState<string[] | null>(account.allowed_folders);
  const changed =
    value.host !== account.host || value.port !== account.port || value.username !== account.username || value.tls_mode !== account.tls_mode;
  const available = useQuery({
    queryKey: ['folders', account.id],
    queryFn: () => api<{ items: FolderDto[] }>(`/accounts/${account.id}/folders`),
    enabled: false,
  });
  const save = useMutation({
    mutationFn: () => {
      const { password, ...rest } = value;
      return api<AccountDto>(`/accounts/${account.id}`, 'PATCH', {
        ...rest,
        allowed_folders: folders,
        ...(password ? { password } : {}),
        ...(changed ? { confirm_connection_change: confirmed } : {}),
      });
    },
    gcTime: 0,
    onSuccess: async () => {
      setValue((v) => ({ ...v, password: '' }));
      await queryClient.invalidateQueries({ queryKey: ['accounts'] });
    },
  });
  // Stored restrictions stay visible even before the folder list is loaded from the server.
  const names = [...new Set([...(available.data?.items.map((f) => f.path) ?? []), ...(folders ?? [])])];
  return (
    <form className="grid gap-4" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
      <AccountFields value={value} onChange={(next) => { setValue(next); save.reset(); }} editing />
      {changed && (
        <CheckboxField label={t('acc.confirmChange')} checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} required />
      )}
      <fieldset className="grid gap-2 rounded-lg border p-4">
        <legend className="px-1 text-sm font-medium">{t('acc.folders')}</legend>
        <CheckboxField label={t('acc.allFolders')} checked={folders === null} onChange={(e) => setFolders(e.target.checked ? null : [])} />
        <Button type="button" variant="outline" size="sm" className="justify-self-start" disabled={available.isFetching} onClick={() => available.refetch()}>
          {t('acc.loadFolders')}
        </Button>
        <ErrorNote error={available.error} />
        {folders !== null && (
          <div className="grid gap-1 sm:grid-cols-2">
            {names.map((name) => (
              <CheckboxField
                key={name}
                label={name}
                checked={folders.includes(name)}
                onChange={(e) => setFolders(e.target.checked ? [...folders, name] : folders.filter((f) => f !== name))}
              />
            ))}
          </div>
        )}
      </fieldset>
      <ErrorNote error={save.error} />
      {save.isSuccess && <Notice>{t('common.saved')}</Notice>}
      <Button className="justify-self-start" disabled={save.isPending}>{t('common.save')}</Button>
    </form>
  );
}

export function AccountDetailPage() {
  const { id } = useParams();
  const account = useQuery({ queryKey: ['accounts', id], queryFn: () => api<AccountDto>(`/accounts/${id}`) });
  if (account.isPending) return <Loading />;
  if (account.isError) return <ErrorNote error={account.error} onRetry={() => account.refetch()} />;
  return (
    <>
      <PageHeader title={account.data.display_name} />
      <EditForm key={account.data.id} account={account.data} />
    </>
  );
}
