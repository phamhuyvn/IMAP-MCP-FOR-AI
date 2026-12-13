import { NavLink, Outlet } from 'react-router';
import { useI18n } from '@/lib/i18n';
import { cn } from '@/lib/utils';

export function AdminPage() {
  const { t } = useI18n();
  return (
    <>
      <nav aria-label={t('nav.admin')} className="mb-6 flex flex-wrap gap-4 border-b">
        {([['users', t('nav.users')], ['settings', t('nav.settings')], ['logs', t('nav.logs')]] as const).map(([to, label]) => (
          <NavLink
            key={to}
            to={`/admin/${to}`}
            className={({ isActive }) =>
              cn('-mb-px border-b-2 py-2 text-sm', isActive ? 'border-primary font-medium' : 'text-muted-foreground border-transparent')
            }
          >
            {label}
          </NavLink>
        ))}
      </nav>
      <Outlet />
    </>
  );
}
