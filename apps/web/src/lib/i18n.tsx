import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { ApiFailure } from './api';
import { en, vi, type MessageKey } from './messages';

export type Language = 'vi' | 'en';
type Translate = (key: MessageKey, values?: Record<string, string | number>) => string;

const Context = createContext<{ language: Language; setLanguage: (l: Language) => void; t: Translate } | null>(null);

export function I18nProvider({ children }: { children: ReactNode }) {
  const [language, setLanguage] = useState<Language>(() => (localStorage.getItem('lang') === 'en' ? 'en' : 'vi'));
  useEffect(() => {
    localStorage.setItem('lang', language);
    document.documentElement.lang = language;
  }, [language]);
  const value = useMemo(() => {
    const table = language === 'en' ? en : vi;
    const t: Translate = (key, values) =>
      Object.entries(values ?? {}).reduce((text, [name, v]) => text.replace(`{${name}}`, String(v)), table[key]);
    return { language, setLanguage, t };
  }, [language]);
  return <Context value={value}>{children}</Context>;
}

export function useI18n() {
  const context = useContext(Context);
  if (!context) throw new Error('I18nProvider is missing');
  return context;
}

export function useErrorText() {
  const { t } = useI18n();
  return (error: unknown): string => {
    if (!(error instanceof ApiFailure)) return t('err.network');
    const key = `err.${error.code}` as MessageKey;
    const translated = key in vi ? t(key) : error.code;
    // Validation and conflict messages from the server name the field or rule that failed.
    return ['VALIDATION_ERROR', 'CONFLICT'].includes(error.code) ? `${translated}: ${error.message}` : translated;
  };
}

export function useDateTime() {
  const { language } = useI18n();
  const format = new Intl.DateTimeFormat(language === 'en' ? 'en-GB' : 'vi-VN', { dateStyle: 'short', timeStyle: 'medium' });
  return (value: string | null) => (value ? format.format(new Date(value)) : null);
}
