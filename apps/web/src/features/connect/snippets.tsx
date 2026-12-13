import type { ConfigSnippets } from '@mailgateway/contracts';
import { CodeBlock, Notice } from '@/components/common';
import { useI18n } from '@/lib/i18n';

export function Snippets({ config }: { config: ConfigSnippets }) {
  const { t } = useI18n();
  return (
    <div className="grid min-w-0 gap-4">
      <CodeBlock title={t('con.url')} value={config.url} />
      <CodeBlock title={t('con.toml')} value={config.codex_toml} filename="mailgateway.config.toml" />
      <p className="text-muted-foreground text-sm">{t('con.merge')}</p>
      <CodeBlock title="PowerShell" value={config.powershell} filename="mailgateway-env.ps1" />
      <CodeBlock title="Bash" value={config.bash} filename="mailgateway-env.sh" />
      <Notice>{t('con.envNote')}</Notice>
      <CodeBlock title={t('con.generic')} value={config.generic_json} />
    </div>
  );
}
