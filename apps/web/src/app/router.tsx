import { createBrowserRouter, Navigate } from 'react-router';
import { AccountDetailPage } from '@/features/accounts/detail';
import { AccountsPage } from '@/features/accounts/list';
import { NewAccountPage } from '@/features/accounts/new';
import { ActivityPage, AdminLogsPage } from '@/features/activity/pages';
import { SettingsPage } from '@/features/admin/settings';
import { UsersPage } from '@/features/admin/users';
import { LoginPage, RegisterPage, ResetPage } from '@/features/auth/pages';
import { ConnectPage } from '@/features/connect/page';
import { DashboardPage } from '@/features/dashboard/page';
import { KeysPage, NewKeyPage } from '@/features/keys/pages';
import { AuthorizePage } from '@/features/oauth/authorize';
import { ProfilePage } from '@/features/profile/page';
import { AdminOnly, Layout } from './layout';

export const router = createBrowserRouter([
  // Public introduction; loaded on demand so its fonts do not weigh on the app.
  { path: '/', lazy: async () => ({ Component: (await import('@/features/landing/page')).LandingPage }) },
  { path: '/login', element: <LoginPage /> },
  { path: '/register', element: <RegisterPage /> },
  { path: '/reset', element: <ResetPage /> },
  { path: '/oauth/authorize', element: <AuthorizePage /> },
  {
    element: <Layout />,
    children: [
      { path: '/dashboard', element: <DashboardPage /> },
      { path: '/accounts', element: <AccountsPage /> },
      { path: '/accounts/new', element: <NewAccountPage /> },
      { path: '/accounts/:id', element: <AccountDetailPage /> },
      { path: '/mcp-keys', element: <KeysPage /> },
      { path: '/mcp-keys/new', element: <NewKeyPage /> },
      { path: '/connect', element: <ConnectPage /> },
      { path: '/activity', element: <ActivityPage /> },
      { path: '/profile', element: <ProfilePage /> },
      {
        element: <AdminOnly />,
        children: [
          { path: '/admin/users', element: <UsersPage /> },
          { path: '/admin/settings', element: <SettingsPage /> },
          { path: '/admin/logs', element: <AdminLogsPage /> },
        ],
      },
      { path: '*', element: <Navigate to="/dashboard" replace /> },
    ],
  },
]);
