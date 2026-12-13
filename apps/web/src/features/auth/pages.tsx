import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent, type ReactNode } from 'react';
import { Link, useLocation, useNavigate } from 'react-router';
import { PASSWORD_MIN_LENGTH, type AuthResponse } from '@mailgateway/contracts';
import { ErrorNote, Field, Notice } from '@/components/common';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { api } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import { sessionKey } from './session';

function Shell({ title, description, children }: { title: string; description?: string; children: ReactNode }) {
  const { t, language, setLanguage } = useI18n();
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-4 p-4">
      <Card className="w-full max-w-sm">
        <CardHeader>
          <CardTitle role="heading" aria-level={1} className="text-xl">{title}</CardTitle>
          {description && <CardDescription>{description}</CardDescription>}
        </CardHeader>
        <CardContent>{children}</CardContent>
      </Card>
      <Button variant="ghost" size="sm" onClick={() => setLanguage(language === 'vi' ? 'en' : 'vi')}>
        {t('nav.language')}
      </Button>
    </main>
  );
}

const values = (event: FormEvent<HTMLFormElement>) => {
  event.preventDefault();
  return Object.fromEntries(new FormData(event.currentTarget)) as Record<string, string>;
};

function useSignIn() {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  return (session: AuthResponse, to: string) => {
    queryClient.clear();
    queryClient.setQueryData(sessionKey, session);
    navigate(to, { replace: true });
  };
}

export function LoginPage() {
  const { t } = useI18n();
  const signIn = useSignIn();
  const location = useLocation();
  const state = location.state as { from?: string; reset?: boolean } | null;
  const login = useMutation({
    mutationFn: (body: object) => api<AuthResponse>('/auth/login', 'POST', body),
    onSuccess: (session) => signIn(session, state?.from ?? '/dashboard'),
  });
  return (
    <Shell title={t('auth.login')} description={t('auth.loginHint')}>
      {state?.reset && <Notice>{t('auth.resetDone')}</Notice>}
      <form className="grid gap-4" onSubmit={(e) => { const v = values(e); login.mutate({ username: v.username, password: v.password }); }}>
        <Field label={t('auth.username')} name="username" autoComplete="username" required />
        <Field label={t('auth.password')} name="password" type="password" autoComplete="current-password" required />
        <ErrorNote error={login.error} />
        <Button disabled={login.isPending}>{t('auth.login')}</Button>
      </form>
    </Shell>
  );
}

/** Reads the one-time token from the URL fragment, then removes it from the address bar. */
function useLinkToken() {
  const [link] = useState(() => {
    const params = new URLSearchParams(window.location.hash.slice(1));
    return { token: params.get('token') ?? '', username: params.get('username') ?? '' };
  });
  if (link.token && window.location.hash) window.history.replaceState(window.history.state, '', window.location.pathname);
  return link;
}

function PasswordPair({ mismatch }: { mismatch: boolean }) {
  const { t } = useI18n();
  return (
    <>
      <Field label={t('auth.password')} hint={t('auth.passwordHint')} name="password" type="password" autoComplete="new-password" minLength={PASSWORD_MIN_LENGTH} required />
      <Field label={t('auth.confirmPassword')} name="confirm" type="password" autoComplete="new-password" required />
      {mismatch && <p role="alert" className="text-destructive text-sm">{t('auth.mismatch')}</p>}
    </>
  );
}

function NeedLink() {
  const { t } = useI18n();
  return (
    <>
      <Notice>{t('auth.needLink')}</Notice>
      <Link className="text-primary text-sm underline" to="/login">{t('auth.login')}</Link>
    </>
  );
}

export function RegisterPage() {
  const { t } = useI18n();
  const signIn = useSignIn();
  const link = useLinkToken();
  const [mismatch, setMismatch] = useState(false);
  const register = useMutation({
    mutationFn: (body: object) => api<AuthResponse>('/auth/register', 'POST', body),
    onSuccess: (session) => signIn(session, '/dashboard'),
  });
  if (!link.token) return <Shell title={t('auth.register')}><NeedLink /></Shell>;
  return (
    <Shell title={t('auth.register')}>
      <form
        className="grid gap-4"
        onSubmit={(e) => {
          const v = values(e);
          setMismatch(v.password !== v.confirm);
          if (v.password === v.confirm) {
            register.mutate({ token: link.token, username: v.username, display_name: v.display_name, password: v.password });
          }
        }}
      >
        <Field label={t('auth.username')} name="username" defaultValue={link.username} autoComplete="username" required />
        <Field label={t('auth.displayName')} name="display_name" autoComplete="name" required />
        <PasswordPair mismatch={mismatch} />
        <ErrorNote error={register.error} />
        <Button disabled={register.isPending}>{t('auth.register')}</Button>
      </form>
    </Shell>
  );
}

export function ResetPage() {
  const { t } = useI18n();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const link = useLinkToken();
  const [mismatch, setMismatch] = useState(false);
  const reset = useMutation({
    mutationFn: (body: object) => api('/auth/reset', 'POST', body),
    onSuccess: () => {
      queryClient.clear();
      navigate('/login', { replace: true, state: { reset: true } });
    },
  });
  if (!link.token) return <Shell title={t('auth.reset')}><NeedLink /></Shell>;
  return (
    <Shell title={t('auth.reset')}>
      <form
        className="grid gap-4"
        onSubmit={(e) => {
          const v = values(e);
          setMismatch(v.password !== v.confirm);
          if (v.password === v.confirm) reset.mutate({ token: link.token, password: v.password });
        }}
      >
        <PasswordPair mismatch={mismatch} />
        <ErrorNote error={reset.error} />
        <Button disabled={reset.isPending}>{t('auth.reset')}</Button>
      </form>
    </Shell>
  );
}
