import { useQueryClient } from '@tanstack/react-query';
import {
  Activity, KeyRound, LayoutDashboard, Languages, LogOut, Mail, Menu, Moon, Plug, ScrollText, Settings, UserRound, Users,
} from 'lucide-react';
import { Dialog } from 'radix-ui';
import { useState } from 'react';
import { Navigate, NavLink, Outlet, useLocation, useNavigate } from 'react-router';
import { Button } from '@/components/ui/button';
import { ErrorNote, Loading } from '@/components/common';
import { sessionKey, useSession } from '@/features/auth/session';
import { api } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import { toggleTheme } from '@/lib/theme';
import { cn } from '@/lib/utils';

function Navigation({ admin, onNavigate }: { admin: boolean; onNavigate?: () => void }) {
  const { t } = useI18n();
  const link = (to: string, label: string, Icon: typeof Mail) => (
    <NavLink
      key={to}
      to={to}
      onClick={onNavigate}
      className={({ isActive }) =>
        cn('hover:bg-accent flex items-center gap-3 rounded-md px-3 py-2 text-sm', isActive && 'bg-accent font-medium')
      }
    >
      <Icon className="size-4" aria-hidden />
      {label}
    </NavLink>
  );
  return (
    <nav className="grid gap-1">
      {link('/dashboard', t('nav.dashboard'), LayoutDashboard)}
      {link('/accounts', t('nav.accounts'), Mail)}
      {link('/mcp-keys', t('nav.keys'), KeyRound)}
      {link('/connect', t('nav.connect'), Plug)}
      {link('/activity', t('nav.activity'), Activity)}
      {link('/profile', t('nav.profile'), UserRound)}
      {admin && (
        <>
          <p className="text-muted-foreground mt-4 px-3 text-xs font-medium uppercase">{t('nav.admin')}</p>
          {link('/admin/users', t('nav.users'), Users)}
          {link('/admin/settings', t('nav.settings'), Settings)}
          {link('/admin/logs', t('nav.logs'), ScrollText)}
        </>
      )}
    </nav>
  );
}

export function Layout() {
  const { t, language, setLanguage } = useI18n();
  const session = useSession();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const location = useLocation();
  const [open, setOpen] = useState(false);

  if (session.isPending) return <div className="p-6"><Loading /></div>;
  if (session.isError) return <div className="p-6"><ErrorNote error={session.error} onRetry={() => session.refetch()} /></div>;
  if (!session.data) return <Navigate to="/login" replace state={{ from: location.pathname }} />;

  const { user } = session.data;
  const admin = user.role === 'ADMIN';
  const logout = async () => {
    await api('/auth/logout', 'POST', {}).catch(() => undefined);
    queryClient.clear();
    queryClient.setQueryData(sessionKey, null);
    navigate('/login');
  };

  return (
    <div className="min-h-dvh md:grid md:grid-cols-[15rem_1fr]">
      <aside className="bg-card sticky top-0 hidden h-dvh overflow-y-auto border-r p-4 md:block">
        <p className="mb-6 px-3 font-semibold">{t('app.name')}</p>
        <Navigation admin={admin} />
      </aside>
      <div className="min-w-0">
        <header className="bg-card flex items-center justify-between gap-2 border-b px-4 py-2">
          <div className="flex items-center gap-2 md:invisible">
            <Dialog.Root open={open} onOpenChange={setOpen}>
              <Dialog.Trigger asChild>
                <Button size="icon" variant="ghost" aria-label={t('nav.menu')}>
                  <Menu aria-hidden />
                </Button>
              </Dialog.Trigger>
              <Dialog.Portal>
                <Dialog.Overlay className="fixed inset-0 z-40 bg-black/50" />
                <Dialog.Content aria-describedby={undefined} className="bg-card fixed inset-y-0 left-0 z-50 w-72 overflow-y-auto border-r p-4">
                  <Dialog.Title className="mb-6 px-3 font-semibold">{t('app.name')}</Dialog.Title>
                  <Navigation admin={admin} onNavigate={() => setOpen(false)} />
                </Dialog.Content>
              </Dialog.Portal>
            </Dialog.Root>
            <span className="font-semibold">MailGateway</span>
          </div>
          <div className="flex items-center gap-1">
            <span className="text-muted-foreground hidden max-w-48 truncate text-sm sm:inline">{user.display_name}</span>
            <Button size="sm" variant="ghost" onClick={() => setLanguage(language === 'vi' ? 'en' : 'vi')}>
              <Languages aria-hidden />
              <span className="hidden sm:inline">{t('nav.language')}</span>
              <span className="sr-only sm:hidden">{t('nav.language')}</span>
            </Button>
            <Button size="icon" variant="ghost" aria-label={t('nav.theme')} onClick={toggleTheme}>
              <Moon aria-hidden />
            </Button>
            <Button size="icon" variant="ghost" aria-label={t('nav.logout')} onClick={logout}>
              <LogOut aria-hidden />
            </Button>
          </div>
        </header>
        <main className="mx-auto w-full max-w-5xl p-4 md:p-8">
          <Outlet />
        </main>
      </div>
    </div>
  );
}

export function AdminOnly() {
  const session = useSession();
  return session.data?.user.role === 'ADMIN' ? <Outlet /> : <Navigate to="/dashboard" replace />;
}
