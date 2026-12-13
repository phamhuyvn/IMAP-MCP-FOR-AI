import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import type { AccountDto, ImapPolicyDto, TestResultDto, TlsMode } from '@mailgateway/contracts';
import { Field, Notice, SelectField, ErrorNote } from '@/components/common';
import { useSession } from '@/features/auth/session';
import { api, ApiFailure } from '@/lib/api';
import { useI18n } from '@/lib/i18n';

export interface AccountValues {
  display_name: string;
  host: string;
  port: number;
  tls_mode: TlsMode;
  username: string;
  password: string;
}

export const emptyAccount: AccountValues = { display_name: '', host: '', port: 993, tls_mode: 'tls', username: '', password: '' };

export const toValues = (account: AccountDto): AccountValues => ({
  display_name: account.display_name,
  host: account.host,
  port: account.port,
  tls_mode: account.tls_mode,
  username: account.username,
  password: '',
});

export function AccountFields({
  value,
  onChange,
  editing = false,
}: {
  value: AccountValues;
  onChange: (next: AccountValues) => void;
  editing?: boolean;
}) {
  const { t } = useI18n();
  const admin = useSession().data?.user.role === 'ADMIN';
  const policy = useQuery({ queryKey: ['imap-policy'], queryFn: () => api<ImapPolicyDto>('/imap-policy') });
  const hosts = policy.data?.hosts;
  const hint = !hosts
    ? t('acc.hostHint')
    : hosts.length
      ? t('acc.hostAllowed', { hosts: hosts.join(', ') })
      : t('acc.hostNone');
  const set = <K extends keyof AccountValues>(key: K, next: AccountValues[K]) => onChange({ ...value, [key]: next });
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <Field label={t('acc.name')} value={value.display_name} onChange={(e) => set('display_name', e.target.value)} maxLength={100} required />
      <Field label={t('acc.host')} hint={hint} list="imap-hosts" value={value.host} onChange={(e) => set('host', e.target.value)} autoCapitalize="none" required />
      <datalist id="imap-hosts">
        {hosts?.map((host) => <option key={host} value={host} />)}
      </datalist>
      {admin && hosts && !hosts.includes(value.host.trim().toLowerCase()) && (
        <Link className="text-primary text-sm underline sm:col-span-2" to="/admin/settings">
          {t('acc.hostManage')}
        </Link>
      )}
      <SelectField
        label={t('acc.tls')}
        value={value.tls_mode}
        onChange={(e) => {
          const mode = e.target.value as TlsMode;
          const standard = value.port === 993 || value.port === 143;
          onChange({ ...value, tls_mode: mode, port: standard ? (mode === 'tls' ? 993 : 143) : value.port });
        }}
      >
        <option value="tls">TLS (993)</option>
        <option value="starttls">STARTTLS (143)</option>
      </SelectField>
      <Field label={t('acc.port')} type="number" min={1} max={65535} value={value.port} onChange={(e) => set('port', Number(e.target.value))} required />
      <Field label={t('acc.username')} value={value.username} onChange={(e) => set('username', e.target.value)} autoComplete="off" autoCapitalize="none" required />
      <Field
        label={t('acc.password')}
        type="password"
        autoComplete="new-password"
        hint={editing ? t('acc.passwordKeep') : undefined}
        value={value.password}
        onChange={(e) => set('password', e.target.value)}
        required={!editing}
      />
    </div>
  );
}

export function TestOutcome({ result, error }: { result: TestResultDto | undefined; error: unknown }) {
  const { t } = useI18n();
  if (error) return <ErrorNote error={error} />;
  if (!result) return null;
  return result.ok ? (
    <Notice>{t('acc.testOk', { count: result.folder_count ?? 0 })}</Notice>
  ) : (
    <ErrorNote error={new ApiFailure(422, result.code ?? 'PROVIDER_UNAVAILABLE', '')} />
  );
}
