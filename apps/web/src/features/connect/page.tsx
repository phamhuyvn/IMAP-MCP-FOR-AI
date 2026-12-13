import { useQuery } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router';
import type { AccountDto, ConfigSnippets, CreatedKeyDto, InstallClient } from '@mailgateway/contracts';
import { CheckboxField, CodeBlock, Empty, ErrorNote, Loading, Notice, PageHeader } from '@/components/common';
import { Button } from '@/components/ui/button';
import { api } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import { Connected } from './connected';
import { Choice, ConnectionStatus, CreateToken, InstallSteps } from './installer';

type Client = 'claude_app' | InstallClient;

function Step({ number, title, children }: { number: number; title: string; children: ReactNode }) {
  return (
    <li className="grid grid-cols-[2rem_1fr] gap-3">
      <span aria-hidden className="border-primary text-primary grid size-8 place-items-center rounded-full border-2 text-sm font-semibold">
        {number}
      </span>
      <section className="grid min-w-0 gap-3 pb-8">
        <h2 className="pt-1 font-semibold">{title}</h2>
        {children}
      </section>
    </li>
  );
}

/** Claude app signs in by itself, so it needs only the address; a new grant means it connected. */
function ClaudeApp({ url }: { url: string }) {
  const { t } = useI18n();
  const [since] = useState(() => new Date().toISOString());
  return (
    <div className="grid min-w-0 gap-3">
      <CodeBlock title={t('con.url')} value={url} />
      <ol className="list-decimal pl-5 text-sm">
        <li>{t('con.app1')}</li>
        <li>{t('con.app2')}</li>
        <li>{t('con.app3')}</li>
      </ol>
      <ConnectionStatus isConnected={(key) => key.kind === 'oauth' && key.status === 'active' && key.created_at >= since} />
    </div>
  );
}

export function ConnectPage() {
  const { t } = useI18n();
  const [params] = useSearchParams();
  const added = params.get('account');
  const accounts = useQuery({ queryKey: ['accounts'], queryFn: () => api<{ items: AccountDto[] }>('/accounts') });
  const config = useQuery({ queryKey: ['connect'], queryFn: () => api<ConfigSnippets>('/connect/config?client=codex') });
  const [picked, setPicked] = useState<string[] | null>(null);
  const [client, setClient] = useState<Client>('claude_app');
  // Kept per client so switching tabs does not lose a token that cannot be shown again.
  const [created, setCreated] = useState<Partial<Record<InstallClient, CreatedKeyDto>>>({});

  const usable = accounts.data?.items.filter((a) => a.enabled) ?? [];
  // Least privilege: preselect only the mailbox just added, or the only one there is.
  const preselected = usable.some((a) => a.id === added) ? [added!] : usable.length === 1 ? [usable[0]!.id] : [];
  const selected = picked ?? preselected;

  return (
    <>
      <PageHeader title={t('nav.connect')} />
      <ErrorNote error={accounts.error ?? config.error} onRetry={() => { void accounts.refetch(); void config.refetch(); }} />
      {(accounts.isPending || config.isPending) && <Loading />}
      {accounts.data && usable.length === 0 && (
        <Empty>
          <p className="mb-3">{t('key.needAccount')}</p>
          <Button asChild><Link to="/accounts/new">{t('acc.add')}</Link></Button>
        </Empty>
      )}
      {usable.length > 0 && config.data && (
        <>
          {added && <Notice>{t('con.added')}</Notice>}
          <ol className="mt-4">
            <Step number={1} title={t('con.pickMail')}>
              {usable.map((account) => (
                <CheckboxField
                  key={account.id}
                  label={`${account.display_name} (${account.host})`}
                  checked={selected.includes(account.id)}
                  onChange={(e) =>
                    setPicked(e.target.checked ? [...selected, account.id] : selected.filter((id) => id !== account.id))
                  }
                />
              ))}
              <p className="text-muted-foreground text-sm">{t('con.privacy')}</p>
            </Step>
            <Step number={2} title={t('con.pickClient')}>
              <Choice
                label={t('con.pickClient')}
                value={client}
                onChange={setClient}
                options={[['claude_app', 'Claude app'], ['claude_code', 'Claude Code'], ['codex', 'Codex']]}
              />
            </Step>
            <Step number={3} title={t('con.install')}>
              {client === 'claude_app' ? (
                <ClaudeApp url={config.data.url} />
              ) : created[client] ? (
                <InstallSteps created={created[client]} client={client} />
              ) : (
                <CreateToken
                  client={client}
                  accountIds={selected}
                  onCreated={(key) => setCreated((all) => ({ ...all, [client]: key }))}
                />
              )}
            </Step>
          </ol>
          <details className="rounded-lg border p-4">
            <summary className="cursor-pointer text-sm font-medium">{t('con.manual')}</summary>
            <div className="mt-4 grid min-w-0 gap-4">
              <CodeBlock title={t('con.url')} value={config.data.url} />
              <CodeBlock title={t('con.toml')} value={config.data.codex_toml} filename="mailgateway.config.toml" />
              <p className="text-muted-foreground text-sm">{t('con.merge')}</p>
              <CodeBlock title={t('con.generic')} value={config.data.generic_json} />
              <Notice>{t('con.envNote')}</Notice>
            </div>
          </details>
        </>
      )}
      {accounts.data && (
        <Connected
          accounts={accounts.data.items}
          // A token that was just revoked or rotated must not stay on screen as something to install.
          onEnded={(id) => setCreated((all) => Object.fromEntries(Object.entries(all).filter(([, key]) => key.id !== id)))}
        />
      )}
    </>
  );
}
