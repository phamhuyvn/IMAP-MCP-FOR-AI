import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router';
import { PASSWORD_MIN_LENGTH, type SessionDto } from '@mailgateway/contracts';
import { CheckboxField, ConfirmButton, ErrorNote, Field, Loading, Notice, PageHeader, StatusBadge } from '@/components/common';
import { Button } from '@/components/ui/button';
import { sessionKey } from '@/features/auth/session';
import { api } from '@/lib/api';
import { useDateTime, useI18n } from '@/lib/i18n';

export function ProfilePage() {
  const { t } = useI18n();
  const date = useDateTime();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [revokeKeys, setRevokeKeys] = useState(false);
  const sessions = useQuery({ queryKey: ['sessions'], queryFn: () => api<{ items: SessionDto[] }>('/auth/sessions') });
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['sessions'] });
  const change = useMutation({
    mutationFn: (body: object) => api('/auth/change-password', 'POST', body),
    gcTime: 0,
    onSuccess: refresh,
  });
  const revoke = useMutation({ mutationFn: (id: string) => api(`/auth/sessions/${id}`, 'DELETE'), onSettled: refresh });
  const logoutAll = useMutation({
    mutationFn: () => api('/auth/logout', 'POST', { all: true, revoke_keys: revokeKeys }),
    onSuccess: () => {
      queryClient.clear();
      queryClient.setQueryData(sessionKey, null);
      navigate('/login');
    },
  });
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    change.mutate(
      { current_password: data.get('current'), new_password: data.get('next'), revoke_keys: data.get('revoke') === 'on' },
      { onSuccess: () => form.reset() },
    );
  };
  return (
    <>
      <PageHeader title={t('nav.profile')} />
      <section className="mb-8 max-w-md">
        <h2 className="mb-3 font-semibold">{t('prof.changePassword')}</h2>
        <form className="grid gap-3" onSubmit={submit}>
          <Field label={t('prof.current')} name="current" type="password" autoComplete="current-password" required />
          <Field label={t('prof.new')} hint={t('auth.passwordHint')} name="next" type="password" autoComplete="new-password" minLength={PASSWORD_MIN_LENGTH} required />
          <CheckboxField label={t('prof.revokeKeys')} name="revoke" />
          <ErrorNote error={change.error} />
          {change.isSuccess && <Notice>{t('common.saved')}</Notice>}
          <Button className="justify-self-start" disabled={change.isPending}>{t('common.save')}</Button>
        </form>
      </section>
      <section>
        <h2 className="mb-3 font-semibold">{t('prof.sessions')}</h2>
        <ErrorNote error={sessions.error ?? revoke.error ?? logoutAll.error} onRetry={() => sessions.refetch()} />
        {sessions.isPending && <Loading />}
        <ul className="mb-4 grid gap-2">
          {sessions.data?.items.map((session) => (
            <li key={session.id} className="flex flex-wrap items-center justify-between gap-2 rounded-md border p-3 text-sm">
              <span>{date(session.created_at)} → {date(session.last_seen_at)}</span>
              {session.current ? (
                <StatusBadge tone="good">{t('prof.current_session')}</StatusBadge>
              ) : (
                <Button size="sm" variant="outline" onClick={() => revoke.mutate(session.id)}>{t('key.revoke')}</Button>
              )}
            </li>
          ))}
        </ul>
        <div className="grid gap-3">
          <CheckboxField label={t('prof.revokeKeys')} checked={revokeKeys} onChange={(e) => setRevokeKeys(e.target.checked)} />
          <ConfirmButton className="justify-self-start" variant="destructive" message={t('prof.logoutAll')} onConfirm={() => logoutAll.mutate()}>
            {t('prof.logoutAll')}
          </ConfirmButton>
        </div>
      </section>
    </>
  );
}
