import { useEffect, useId, useRef, useState } from 'react';
import { browser } from 'wxt/browser';
import { listCustomSites, removeSite } from '@/lib/sites';
import { t } from '@/lib/strings';

/** 'https://canvas.school.edu/*' → 'canvas.school.edu' */
function hostOf(pattern: string): string {
  return pattern.slice('https://'.length, -'/*'.length);
}

export default function Sites() {
  const [sites, setSites] = useState<string[] | null>(null);
  const [removing, setRemoving] = useState<ReadonlySet<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const removingRef = useRef<Set<string>>(new Set());
  const loadSeqRef = useRef(0);
  const mountedRef = useRef(true);
  const headingId = useId();
  const listHeadingId = useId();

  function load() {
    const seq = ++loadSeqRef.current;
    listCustomSites()
      .then((next) => {
        if (!mountedRef.current || loadSeqRef.current !== seq) return;
        setSites(next);
        setError((current) => (current === t.sites.loadError ? null : current));
      })
      .catch(() => {
        if (mountedRef.current && loadSeqRef.current === seq) setError(t.sites.loadError);
      });
  }

  useEffect(() => {
    mountedRef.current = true;
    const onChange = () => load();
    browser.permissions.onAdded.addListener(onChange);
    browser.permissions.onRemoved.addListener(onChange);
    load();
    return () => {
      mountedRef.current = false;
      browser.permissions.onAdded.removeListener(onChange);
      browser.permissions.onRemoved.removeListener(onChange);
    };
  }, []);

  function setRemovingState() {
    if (mountedRef.current) setRemoving(new Set(removingRef.current));
  }

  function handleRemove(pattern: string) {
    if (removingRef.current.has(pattern)) return;
    removingRef.current.add(pattern);
    setRemovingState();
    setError(null);
    removeSite(pattern)
      .catch(() => {
        if (mountedRef.current) setError(t.sites.removeError);
      })
      .finally(() => {
        removingRef.current.delete(pattern);
        setRemovingState();
        load();
      });
  }

  return (
    <section aria-labelledby={headingId} className="space-y-4">
      <h2 id={headingId} className="text-sm font-semibold text-slate-900 dark:text-slate-100">
        {t.sites.heading}
      </h2>

      <p className="rounded-lg border border-slate-200 bg-slate-50/60 p-3 text-xs text-slate-700 dark:border-slate-700 dark:bg-slate-800/60 dark:text-slate-300">
        {t.sites.help}
      </p>

      {error && (
        <p
          role="alert"
          className="rounded-md border border-red-200 bg-red-50 px-2.5 py-2 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/60 dark:text-red-300"
        >
          {error}
        </p>
      )}

      <div className="space-y-2">
        <h3 id={listHeadingId} className="text-xs font-semibold text-slate-800 dark:text-slate-200">
          {t.sites.listHeading}
        </h3>
        {sites !== null && sites.length === 0 && (
          <p className="text-xs text-slate-600 dark:text-slate-400">{t.sites.empty}</p>
        )}
        {sites !== null && sites.length > 0 && (
          <ul aria-labelledby={listHeadingId} className="space-y-1.5">
            {sites.map((pattern) => {
              const host = hostOf(pattern);
              return (
                <li
                  key={pattern}
                  className="flex items-center justify-between gap-2 rounded-md border border-slate-200 px-2.5 py-1.5 dark:border-slate-700"
                >
                  <span className="truncate font-mono text-xs text-slate-900 dark:text-slate-100">{host}</span>
                  <button
                    type="button"
                    aria-label={`${t.sites.remove} ${host}`}
                    disabled={removing.has(pattern)}
                    onClick={() => handleRemove(pattern)}
                    className="shrink-0 cursor-pointer rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-800 transition-colors hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-600 focus-visible:ring-offset-1 disabled:cursor-not-allowed disabled:opacity-50 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700 dark:focus-visible:ring-offset-slate-900"
                  >
                    {t.sites.remove}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </section>
  );
}
