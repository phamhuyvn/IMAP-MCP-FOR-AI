import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import type { AdminUserDto, OneTimeLinkDto, UserStatus } from '@mailgateway/contracts';
import { CodeBlock, ConfirmButton, ErrorNote, Field, Loading, Notice, PageHeader, SelectField, StatusBadge } from '@/components/common';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { useSession } from '@/features/auth/session';
import { api } from '@/lib/api';
import { useI18n } from '@/lib/i18n';

function UserCard({ user, self, onLink }: { user: AdminUserDto; self: boolean; onLink: (link: OneTimeLinkDto) => void }) {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const update = useMutation({
    mutationFn: (patch: object) => api(`/admin/users/${user.id}`, 'PATCH', patch),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['users'] }),
  });
  const reset = useMutation({
    mutationFn: () => api<OneTimeLinkDto>(`/admin/users/${user.id}/reset`, 'POST', { revoke_keys: true }),
    gcTime: 0,
    onSuccess: onLink,
  });
  const status = (next: UserStatus, label: string) => (
    <ConfirmButton size="sm" variant="outline" message={`${t('adm.statusConfirm')} (${user.username})`} onConfirm={() => update.mutate({ status: next })}>
      {label}
    </ConfirmButton>
  );
  const quota = (name: 'quota_accounts' | 'quota_keys', label: string) => (
    <Field
      label={`${label} (${user.username})`}
      type="number"
      min={0}
      max={name === 'quota_keys' ? 100 : 50}
      placeholder={t('adm.quotaDefault')}
      defaultValue={user[name] ?? ''}
      onBlur={(e) => {
        const next = e.target.value === '' ? null : Number(e.target.value);
        if (next !== user[name]) update.mutate({ [name]: next });
      }}
    />
  );
  return (
    <Card data-testid={`user-${user.username}`}>
      <CardContent className="grid gap-3 text-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-semibold break-all">{user.username}</h2>
          <div className="flex gap-2">
            <StatusBadge tone="muted">{user.role}</StatusBadge>
            <StatusBadge tone={user.status === 'ACTIVE' ? 'good' : 'bad'}>{user.status}</StatusBadge>
          </div>
        </div>
        <p className="text-muted-foreground">
          {user.display_name} · {t('adm.counts', { accounts: user.account_count, keys: user.key_count })}
        </p>
        <div className="grid gap-3 sm:grid-cols-2">
          {quota('quota_accounts', t('adm.quotaAccounts'))}
          {quota('quota_keys', t('adm.quotaKeys'))}
        </div>
        <div className="flex flex-wrap gap-2">
          {!self && (user.status === 'ACTIVE' ? (
            <>
              {status('LOCKED', t('adm.lock'))}
              {status('DISABLED', t('adm.disableUser'))}
            </>
          ) : (
            status('ACTIVE', t('adm.unlock'))
          ))}
          <ConfirmButton size="sm" variant="outline" message={t('adm.resetConfirm')} onConfirm={() => reset.mutate()}>
            {t('adm.reset')}
          </ConfirmButton>
        </div>
        <ErrorNote error={update.error ?? reset.error} />
      </CardContent>
    </Card>
  );
}

export function UsersPage() {
  const { t } = useI18n();
  const session = useSession();
  const [link, setLink] = useState<OneTimeLinkDto | null>(null);
  const users = useQuery({ queryKey: ['users'], queryFn: () => api<{ items: AdminUserDto[] }>('/admin/users') });
  const invite = useMutation({
    mutationFn: (body: object) => api<OneTimeLinkDto>('/admin/invitations', 'POST', body),
    gcTime: 0,
    onSuccess: setLink,
  });
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    setLink(null);
    invite.mutate({ username: data.get('username'), role: data.get('role') });
  };
  return (
    <>
      <PageHeader title={t('nav.users')} />
      <form className="mb-4 flex flex-wrap items-end gap-3" onSubmit={submit}>
        <Field label={t('auth.username')} name="username" autoCapitalize="none" required />
        <SelectField label={t('adm.role')} name="role" defaultValue="USER">
          <option value="USER">USER</option>
          <option value="ADMIN">ADMIN</option>
        </SelectField>
        <Button disabled={invite.isPending}>{t('adm.invite')}</Button>
      </form>
      <ErrorNote error={invite.error} />
      {link && (
        <div className="mb-6 grid gap-2">
          <Notice>{t('adm.link')}</Notice>
          <CodeBlock title="URL" value={link.url} />
        </div>
      )}
      <ErrorNote error={users.error} onRetry={() => users.refetch()} />
      {users.isPending && <Loading />}
      <div className="grid gap-4">
        {users.data?.items.map((user) => (
          <UserCard key={user.id} user={user} self={user.id === session.data?.user.id} onLink={setLink} />
        ))}
      </div>
    </>
  );
}
