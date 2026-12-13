import '@fontsource/be-vietnam-pro/latin-400.css';
import '@fontsource/be-vietnam-pro/latin-600.css';
import '@fontsource/be-vietnam-pro/latin-800.css';
import '@fontsource/be-vietnam-pro/vietnamese-400.css';
import '@fontsource/be-vietnam-pro/vietnamese-600.css';
import '@fontsource/be-vietnam-pro/vietnamese-800.css';
import './landing.css';
import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { useSession } from '@/features/auth/session';
import { useI18n } from '@/lib/i18n';
import { copy } from './copy';

/** A sample mailbox the visitor can put requests to. Whatever is asked, the unread mail stays unread. */
function Demo({ text }: { text: (typeof copy)['vi'] }) {
  const [asked, setAsked] = useState(0);
  const request = text.requests[asked]!;
  return (
    <figure className="lp-demo">
      <div className="lp-inbox">
        <p className="lp-inbox-head">
          <strong>{text.inbox}</strong>
          <span>{text.unread}</span>
        </p>
        <ul>
          {text.mails.map((mail, index) => (
            <li key={mail.from} className={request.reads.includes(index) ? 'lp-mail lp-mail-read' : 'lp-mail'}>
              <span className="lp-dot" aria-hidden />
              <span className="lp-from">{mail.from}</span>
              <span className="lp-subject">{mail.subject}</span>
            </li>
          ))}
        </ul>
      </div>
      <div className="lp-chat">
        <div className="lp-asks" role="group" aria-label={text.tryIt}>
          <p>{text.tryIt}</p>
          {text.requests.map((item, index) => (
            <button key={item.ask} type="button" aria-pressed={index === asked} onClick={() => setAsked(index)}>
              {item.ask}
            </button>
          ))}
        </div>
        {/* The key restarts the entrance when another request is chosen. */}
        <div key={asked} className="lp-answer" aria-live="polite">
          {request.refused && <span className="lp-stamp">{text.stamp}</span>}
          <p>{request.answer}</p>
        </div>
      </div>
      <figcaption>{text.demoNote}</figcaption>
    </figure>
  );
}

export function LandingPage() {
  const { language, setLanguage } = useI18n();
  const text = copy[language];
  const signedIn = Boolean(useSession().data);
  const primary = signedIn ? { to: '/connect', label: text.open } : { to: '/login', label: text.signIn };
  useEffect(() => {
    document.title = `MailGateway MCP: ${text.title}`;
    return () => { document.title = 'MailGateway MCP'; };
  }, [text.title]);

  return (
    <div className="lp">
      <header className="lp-wrap lp-bar">
        <span className="lp-brand">MailGateway</span>
        <nav>
          <button type="button" onClick={() => setLanguage(language === 'vi' ? 'en' : 'vi')}>{text.language}</button>
          <Link className="lp-button lp-button-quiet" to={primary.to}>{primary.label}</Link>
        </nav>
      </header>

      <main>
        <section className="lp-wrap lp-hero">
          <h1>{text.title}</h1>
          <p>{text.lead}</p>
          <div className="lp-actions">
            <Link className="lp-button" to={signedIn ? '/accounts/new' : '/login'}>{text.start}</Link>
            <a href="#steps">{text.how}</a>
          </div>
          <Demo text={text} />
        </section>

        <section className="lp-wrap" id="steps" aria-labelledby="steps-title">
          <h2 id="steps-title">{text.stepsTitle}</h2>
          <ol className="lp-steps">
            {text.steps.map((step) => (
              <li key={step.title}>
                <h3>{step.title}</h3>
                <p>{step.body}</p>
              </li>
            ))}
          </ol>
        </section>

        <section className="lp-wrap" aria-labelledby="limits-title">
          <h2 id="limits-title">{text.limitsTitle}</h2>
          <div className="lp-ledger">
            <div>
              <h3>{text.canTitle}</h3>
              <ul>{text.can.map((item) => <li key={item}>{item}</li>)}</ul>
            </div>
            <div className="lp-cannot">
              <h3>{text.cannotTitle}</h3>
              <ul>{text.cannot.map((item) => <li key={item}>{item}</li>)}</ul>
            </div>
          </div>
          <p className="lp-note">{text.privacy}</p>
        </section>

        <section className="lp-wrap" aria-labelledby="price-title">
          <h2 id="price-title">{text.priceTitle}</h2>
          <div className="lp-price">
            <p className="lp-amount">{text.price}</p>
            <div>
              <p>{text.priceBody}</p>
              <ul>{text.priceIncludes.map((item) => <li key={item}>{item}</li>)}</ul>
            </div>
          </div>
        </section>

        <section className="lp-wrap lp-end">
          <h2>{text.endTitle}</h2>
          <p>{text.endBody}</p>
          <Link className="lp-button" to={primary.to}>{primary.label}</Link>
        </section>
      </main>

      <footer className="lp-wrap lp-footer">
        <p>© 2026 Phạm Đức Huy, AGPL-3.0</p>
        <a href="https://github.com/phamhuyvn/IMAP-MCP-FOR-AI" rel="noreferrer">{text.source}</a>
      </footer>
    </div>
  );
}
