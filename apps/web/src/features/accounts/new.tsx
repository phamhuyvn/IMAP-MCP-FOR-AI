import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import type { AccountDto, TestResultDto } from '@mailgateway/contracts';
import { ErrorNote, PageHeader } from '@/components/common';
import { Button } from '@/components/ui/button';
import { api } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import { AccountFields, emptyAccount, TestOutcome } from './form';

export function NewAccountPage() {
  const { t } = useI18n();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [value, setValue] = useState(emptyAccount);
  const test = useMutation({ mutationFn: () => api<TestResultDto>('/accounts/test', 'POST', value), gcTime: 0 });
  const save = useMutation({
    mutationFn: (saveDisabled: boolean) => api<AccountDto>('/accounts', 'POST', { ...value, save_disabled: saveDisabled }),
    gcTime: 0,
    onSuccess: async (account) => {
      await queryClient.invalidateQueries({ queryKey: ['accounts'] });
      // A disabled mailbox cannot be granted, so there is nothing to connect yet.
      navigate(account.enabled ? `/connect?account=${account.id}` : '/accounts');
    },
  });
  return (
    <>
      <PageHeader title={t('acc.add')} />
      <form
        className="grid gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate(false);
        }}
      >
        <AccountFields value={value} onChange={(next) => { setValue(next); test.reset(); save.reset(); }} />
        <TestOutcome result={test.data} error={test.error} />
        <ErrorNote error={save.error} />
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="outline"
            disabled={test.isPending}
            onClick={(e) => { if (e.currentTarget.form?.reportValidity()) test.mutate(); }}
          >
            {t('acc.test')}
          </Button>
          <Button disabled={save.isPending}>{t('common.save')}</Button>
          {save.isError && (
            <Button type="button" variant="secondary" onClick={() => save.mutate(true)}>{t('acc.saveDisabled')}</Button>
          )}
        </div>
      </form>
    </>
  );
}
