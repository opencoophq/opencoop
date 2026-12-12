import { useTranslations } from 'next-intl';
import {
  ArrowRight,
  ArrowLeftRight,
  Users,
  Banknote,
  Landmark,
  FileText,
  Layers,
  CircleCheck,
  Server,
  Cloud,
} from 'lucide-react';
import { Link, routing } from '@/i18n/routing';
import { NewsletterSignup } from '@/components/marketing/newsletter-signup';
import HomeHeader, { Docs, Logo } from './home-header';
import './home-tokens.css';
import './home.css';

const features = [
  ['register', Users],
  ['classes', ArrowLeftRight],
  ['dividends', Banknote],
  ['bank', Landmark],
  ['documents', FileText],
  ['multi', Layers],
] as const;

// Fictional Belgian example. Keep the approved amounts and Belgian formatting in every locale.
const payments = [
  ['Jan De Smet', 40, '€ 560,00', false],
  ['Annelies Peeters', 25, '€ 350,00', false],
  ['CVBA Groene Toekomst', 120, '€ 1.680,00', true],
  ['Marc Van Damme', 15, '€ 210,00', false],
] as const;

function DividendPreview() {
  const t = useTranslations('homepage');

  return (
    <figure className="preview-wrap" aria-label={t('preview')}>
      <output className="float-card">
        <span className="t">{t('bank')}</span>
        <span className="s">
          <span className="num">143</span> {t('matched')}
        </span>
        <span className="bar">
          <span className="bar-track">
            <span className="bar-fill"></span>
          </span>
          <b>100%</b>
        </span>
        <span className="done">
          <CircleCheck className="icon" aria-hidden />
          {t('done')}
        </span>
      </output>
      <div className="preview">
        <div className="preview-head">
          <div className="preview-title">{t('year')}</div>
          <div className="preview-sub">Vlaamse Wind cv · {t('coop')}</div>
        </div>
        <dl className="stats">
          <div className="stat">
            <dt>{t('total')}</dt>
            <dd className="num">€ 36.480</dd>
          </div>
          <div className="stat">
            <dt>{t('tax')}</dt>
            <dd className="num">30% (€ 10.944)</dd>
          </div>
          <div className="stat net">
            <dt>{t('net')}</dt>
            <dd className="num">€ 25.536</dd>
          </div>
        </dl>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th scope="col">{t('holder')}</th>
                <th scope="col" className="r col-shares">
                  {t('shares')}
                </th>
                <th scope="col" className="r">
                  {t('amount')}
                </th>
                <th scope="col">{t('status')}</th>
              </tr>
            </thead>
            <tbody>
              {payments.map(([name, shares, amount, pending]) => (
                <tr key={name}>
                  <td>
                    {name}
                    <span className="sub num">
                      {shares} {t('sharesUnit')}
                    </span>
                  </td>
                  <td className="r num col-shares">{shares}</td>
                  <td className="r num">{amount}</td>
                  <td>
                    <span className={pending ? 'status wait' : 'status ok'}>
                      {t(pending ? 'pending' : 'paid')}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="preview-foot">
          <span>{t('count')}</span>
          <span className="num">€ 20,00 {t('gross')}</span>
        </div>
      </div>
    </figure>
  );
}

export default function HomePage() {
  const legal = useTranslations('legal');
  const footer = useTranslations('landing.footer');
  const t = useTranslations('homepage');
  return (
    <div className="oc-home">
      <HomeHeader />
      <main id="main">
        <section className="hero" id="top">
          <div className="frame hero-grid">
            <div>
              <span className="pill">
                <i></i>
                {t('badge')}
              </span>
              <h1>{t('title')}</h1>
              <p className="lead">{t('lead')}</p>
              <div className="cta-row">
                <Link className="btn btn-primary" id="aan-de-slag" href="/pricing">
                  {t('start')} <ArrowRight className="icon" aria-hidden />
                </Link>
                <Link className="btn btn-secondary" id="demo" href="/demo">
                  {t('demo')}
                </Link>
              </div>
              <ul className="checks">
                <li>
                  <CircleCheck className="icon" aria-hidden />
                  {t('ownership')}
                </li>
                <li>
                  <CircleCheck className="icon" aria-hidden />
                  {t('multi')}
                </li>
                <li>
                  <CircleCheck className="icon" aria-hidden />
                  {t('ready')}
                </li>
              </ul>
            </div>

            <DividendPreview />
          </div>
        </section>

        <section className="section alt" id="functionaliteiten">
          <div className="frame">
            <div className="section-head">
              <div className="eyebrow">{t('features')}</div>
              <h2>{t('featuresTitle')}</h2>
              <p>{t('intro')}</p>
            </div>
            <div className="cards">
              {features.map(([name, Icon]) => (
                <article className="card" key={name}>
                  <div className="tile">
                    <Icon className="icon" aria-hidden />
                  </div>
                  <h3>{t(name)}</h3>
                  <p>{t(`${name}Text`)}</p>
                  {name === 'multi' && (
                    <div className="chips">
                      <span className="chip">Vlaamse Wind cv</span>
                      <span className="chip">Zonnekracht Kempen cv</span>
                    </div>
                  )}
                </article>
              ))}
            </div>
          </div>
        </section>

        <section className="band" id="open-source">
          <div className="frame os-grid">
            <div>
              <div className="eyebrow">{t('source')}</div>
              <h2>{t('sourceTitle')}</h2>
              <p className="lead">{t('sourceText')}</p>
              <ul className="ticks">
                <li>
                  <CircleCheck className="icon" aria-hidden />
                  {t('publicCode')}
                </li>
                <li>
                  <CircleCheck className="icon" aria-hidden />
                  {t('export')}
                </li>
                <li>
                  <CircleCheck className="icon" aria-hidden />
                  {t('choose')}
                </li>
              </ul>
              <div className="cta-row">
                <Link className="btn btn-primary" id="gesprek" href="/contact">
                  {t('contact')}
                </Link>
                <Link className="btn btn-secondary" href="/demo">
                  {t('demo')}
                </Link>
              </div>
            </div>
            <div className="os-cards">
              <div className="lcard">
                <div className="row">
                  <span className="tile">
                    <Server className="icon" aria-hidden />
                  </span>
                  <h3>{t('self')}</h3>
                </div>
                <p>{t('selfText')}</p>
              </div>
              <div className="lcard">
                <div className="row">
                  <span className="tile">
                    <Cloud className="icon" aria-hidden />
                  </span>
                  <h3>{t('managed')}</h3>
                </div>
                <p>{t('managedText')}</p>
              </div>
              <div className="licence">
                <div>
                  <div className="k">{t('license')}</div>
                  <div className="v">AGPL-3.0</div>
                </div>
                <span className="sep"></span>
                <div>
                  <div className="k">{t('code')}</div>
                  <div className="v">
                    <a href="https://github.com/opencoophq/opencoop">{t('public')}</a>
                  </div>
                </div>
                <span className="sep"></span>
                <div>
                  <div className="k">Lock-in</div>
                  <div className="v">{t('none')}</div>
                </div>
              </div>
            </div>
          </div>
        </section>
      </main>
      <footer className="site-footer">
        <NewsletterSignup
          source="website-footer"
          className="home-newsletter max-w-6xl mx-auto px-6 pt-4 pb-10 mb-8 border-b"
        />
        <div className="frame footer-row">
          <span className="footer-logo">
            <Logo height={24} />
          </span>
          <details className="company">
            <summary>© 2026 OpenCoop · Armlab BV · AGPL-3.0</summary>
            <p>{footer('company')}</p>
            <div className="footer-links">
              <Link href="/privacy">{legal('privacyTitle')}</Link>
              <Link href="/terms">{legal('termsTitle')}</Link>
              <Link href="/dpa">{legal('dpaTitle')}</Link>
            </div>
            <nav className="footer-links" aria-label={footer('language')}>
              {routing.locales.map((locale) => (
                <Link key={locale} href="/" locale={locale} hrefLang={locale}>
                  {locale.toUpperCase()}
                </Link>
              ))}
            </nav>
          </details>
          <nav className="footer-links" aria-label={t('footer')}>
            <Docs />
            <Link href="/pricing">{t('pricing')}</Link>
          </nav>
        </div>
      </footer>
    </div>
  );
}
