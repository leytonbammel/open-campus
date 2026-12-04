import { useId } from 'react';
import { browser } from 'wxt/browser';
import { REPO_URL, t } from '@/lib/strings';

export default function About() {
  const version = browser.runtime.getManifest().version;
  const headingId = useId();

  return (
    <section aria-labelledby={headingId} className="space-y-4">
      <h2 id={headingId} className="text-sm font-semibold text-slate-900 dark:text-slate-100">
        {t.about.heading}
      </h2>

      <dl className="space-y-2.5 rounded-lg border border-slate-200 bg-slate-50/60 p-3 text-xs dark:border-slate-700 dark:bg-slate-800/60">
        <div className="flex items-center justify-between gap-2">
          <dt className="font-medium text-slate-600 dark:text-slate-400">{t.about.versionLabel}</dt>
          <dd className="font-mono text-slate-900 dark:text-slate-100">{version}</dd>
        </div>
        <div className="flex items-center justify-between gap-2">
          <dt className="font-medium text-slate-600 dark:text-slate-400">{t.about.licenseLabel}</dt>
          <dd className="text-slate-900 dark:text-slate-100">{t.about.license}</dd>
        </div>
        <div className="flex items-center justify-between gap-2">
          <dt className="font-medium text-slate-600 dark:text-slate-400">{t.about.repoLabel}</dt>
          <dd>
            <a
              href={REPO_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="font-medium text-sky-700 underline underline-offset-2 hover:text-sky-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-600 focus-visible:ring-offset-1 dark:text-sky-400 dark:hover:text-sky-300 dark:focus-visible:ring-offset-slate-900"
            >
              {t.about.repoLinkText}
            </a>
          </dd>
        </div>
      </dl>

      <p className="rounded-lg border border-slate-200 bg-white p-3 text-xs text-slate-700 dark:border-slate-700 dark:bg-slate-800/40 dark:text-slate-300">
        {t.about.privacy}
      </p>
    </section>
  );
}
