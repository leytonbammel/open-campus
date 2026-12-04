import { useEffect, useId, useRef, useState } from 'react';
import { browser } from 'wxt/browser';
import {
  DEFAULT_SETTINGS,
  getSettings,
  watchSettings,
  type Settings,
} from '@/lib/storage/settings';
import {
  applyTheme,
  deleteTheme,
  duplicateTheme,
  listThemes,
  saveTheme,
} from '@/lib/storage/themes-store';
import { t } from '@/lib/strings';
import { resolveSlot } from '@/lib/themes/dark-mode';
import type { Theme } from '@/lib/themes/schema';
import { exportThemeCode, exportThemeJson, importTheme } from '@/lib/themes/share';

export interface ThemesProps {
  onEdit?: (id: string) => void;
  onNew?: () => void;
}

const MAX_IMPORT_FILE_BYTES = 100 * 1024;
const COPIED_STATUS_MS = 2000;

interface ImportErrorState {
  message: string;
  details?: string[];
}

function readPrefersDark(): boolean {
  return globalThis.matchMedia?.('(prefers-color-scheme: dark)')?.matches ?? false;
}

function isPreset(theme: Theme): boolean {
  return theme.id.startsWith('preset:');
}

function toSafeFilename(name: string): string {
  const cleaned = name
    .replace(/[^a-zA-Z0-9._ -]/g, '')
    .replace(/\s+/g, '-')
    .replace(/^\.+/, '')
    .replace(/\.+$/, '')
    .trim();
  return `${cleaned || 'theme'}.json`;
}

function getImageHosts(theme: Theme): string[] {
  const urls: string[] = [];
  if (theme.sidebarStyle.kind === 'image') {
    urls.push(theme.sidebarStyle.url);
  }
  urls.push(...theme.cardImages);
  const hosts = new Set<string>();
  for (const raw of urls) {
    try {
      hosts.add(new URL(raw).host);
    } catch {
      // Already validated by validateTheme.
    }
  }
  return [...hosts];
}

function ThemeSwatch({ theme }: { theme: Theme }) {
  const previewColors = [
    theme.colors.bg0,
    theme.colors.sidebar,
    theme.colors.links,
    theme.cardPalette[0] ?? theme.colors.bg2,
  ];
  return (
    <span aria-hidden="true" className="flex h-4 w-full overflow-hidden rounded border border-black/10">
      {previewColors.map((color, index) => (
        <span key={index} className="h-full flex-1" style={{ backgroundColor: color }} />
      ))}
    </span>
  );
}

export default function Themes({ onEdit, onNew }: ThemesProps) {
  const [themes, setThemes] = useState<Theme[]>([]);
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const [prefersDark, setPrefersDark] = useState<boolean>(readPrefersDark);
  const [error, setError] = useState<string | null>(null);

  const [importText, setImportText] = useState('');
  const [importError, setImportError] = useState<ImportErrorState | null>(null);
  const [pendingImport, setPendingImport] = useState<Theme | null>(null);

  const [pendingDelete, setPendingDelete] = useState<Theme | null>(null);

  const [isDuplicating, setIsDuplicating] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [isSavingImport, setIsSavingImport] = useState(false);

  const [copiedThemeId, setCopiedThemeId] = useState<string | null>(null);
  const [copyFallback, setCopyFallback] = useState<{ themeId: string; code: string } | null>(null);

  const mountedRef = useRef(true);
  const listSeqRef = useRef(0);
  const duplicatingRef = useRef(false);
  const deletingRef = useRef(false);
  const savingImportRef = useRef(false);
  const copiedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const copyFallbackInputRef = useRef<HTMLInputElement | null>(null);
  const deleteCancelBtnRef = useRef<HTMLButtonElement | null>(null);
  const deleteBtnRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const themesHeadingRef = useRef<HTMLHeadingElement | null>(null);
  const importConfirmHeadingRef = useRef<HTMLHeadingElement | null>(null);

  const themesHeadingId = useId();
  const importHeadingId = useId();
  const importTextareaId = useId();
  const importFileId = useId();
  const deleteDialogTitleId = useId();
  const copyFallbackInputId = useId();

  useEffect(() => {
    const mq = globalThis.matchMedia?.('(prefers-color-scheme: dark)');
    if (!mq?.addEventListener) return;
    const onChange = (event: MediaQueryListEvent) => setPrefersDark(event.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    let cancelled = false;
    let hasLiveSettingsUpdate = false;

    const refreshThemes = () => {
      const seq = ++listSeqRef.current;
      listThemes()
        .then((next) => {
          if (!cancelled && listSeqRef.current === seq) setThemes(next);
        })
        .catch(() => {
          if (!cancelled && listSeqRef.current === seq) setError(t.themes.loadError);
        });
    };

    const unsubscribeSettings = watchSettings((nextSettings) => {
      if (cancelled) return;
      hasLiveSettingsUpdate = true;
      setSettings(nextSettings);
    });

    const onLocalStorageChanged = (changes: Record<string, unknown>, area: string) => {
      if (area === 'local' && 'savedThemes' in changes) {
        refreshThemes();
      }
    };
    browser.storage.onChanged.addListener(onLocalStorageChanged);

    getSettings()
      .then((initialSettings) => {
        if (!cancelled && !hasLiveSettingsUpdate) setSettings(initialSettings);
      })
      .catch(() => {
        if (!cancelled) setError(t.themes.loadError);
      });

    refreshThemes();

    return () => {
      cancelled = true;
      mountedRef.current = false;
      unsubscribeSettings();
      browser.storage.onChanged.removeListener(onLocalStorageChanged);
      if (copiedTimerRef.current !== null) {
        clearTimeout(copiedTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (copyFallback && copyFallbackInputRef.current) {
      copyFallbackInputRef.current.focus();
      copyFallbackInputRef.current.select();
    }
  }, [copyFallback]);

  useEffect(() => {
    if (pendingDelete && deleteCancelBtnRef.current) {
      deleteCancelBtnRef.current.focus();
    }
  }, [pendingDelete]);

  useEffect(() => {
    if (pendingImport && importConfirmHeadingRef.current) {
      importConfirmHeadingRef.current.focus();
    }
  }, [pendingImport]);

  const activeSlot = resolveSlot(settings.darkMode, settings.darkSchedule, new Date(), prefersDark);
  const activeThemeId = settings.themingEnabled
    ? activeSlot === 'dark'
      ? settings.darkThemeId
      : settings.lightThemeId
    : null;

  async function reloadThemes() {
    const seq = ++listSeqRef.current;
    const next = await listThemes();
    if (mountedRef.current && listSeqRef.current === seq) {
      setThemes(next);
    }
  }

  async function handleApply(themeId: string) {
    setError(null);
    try {
      await applyTheme(themeId);
    } catch {
      if (mountedRef.current) setError(t.themes.actionError);
    }
  }

  async function handleDuplicate(themeId: string) {
    if (duplicatingRef.current) return;
    duplicatingRef.current = true;
    setIsDuplicating(true);
    setError(null);
    try {
      await duplicateTheme(themeId);
      await reloadThemes();
    } catch {
      if (mountedRef.current) setError(t.themes.actionError);
    } finally {
      duplicatingRef.current = false;
      if (mountedRef.current) setIsDuplicating(false);
    }
  }

  function handleCancelDelete() {
    if (deletingRef.current) return;
    const targetId = pendingDelete?.id;
    setPendingDelete(null);
    if (targetId) {
      deleteBtnRefs.current[targetId]?.focus();
    }
  }

  async function handleConfirmDelete() {
    if (!pendingDelete || deletingRef.current) return;
    deletingRef.current = true;
    setIsDeleting(true);
    const id = pendingDelete.id;
    setError(null);
    try {
      await deleteTheme(id);
      if (mountedRef.current) {
        setPendingDelete(null);
        themesHeadingRef.current?.focus();
      }
      await reloadThemes();
    } catch {
      if (mountedRef.current) setError(t.themes.actionError);
    } finally {
      deletingRef.current = false;
      if (mountedRef.current) setIsDeleting(false);
    }
  }

  function handleExportFile(theme: Theme) {
    const blob = new Blob([exportThemeJson(theme)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    try {
      const link = document.createElement('a');
      link.href = url;
      link.download = toSafeFilename(theme.name);
      link.click();
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  async function handleCopyCode(theme: Theme) {
    const code = exportThemeCode(theme);
    setCopyFallback(null);
    if (copiedTimerRef.current !== null) {
      clearTimeout(copiedTimerRef.current);
      copiedTimerRef.current = null;
    }

    try {
      if (!navigator.clipboard?.writeText) {
        throw new Error('clipboard unavailable');
      }
      await navigator.clipboard.writeText(code);
      if (!mountedRef.current) return;
      setCopiedThemeId(theme.id);
      copiedTimerRef.current = setTimeout(() => {
        if (mountedRef.current) setCopiedThemeId(null);
      }, COPIED_STATUS_MS);
    } catch {
      if (!mountedRef.current) return;
      setCopiedThemeId(null);
      setCopyFallback({ themeId: theme.id, code });
    }
  }

  function processImportText(rawText: string) {
    setImportError(null);
    setPendingImport(null);
    const result = importTheme(
      rawText,
      themes.map((th) => th.name),
    );
    if (!result.ok) {
      setImportError({
        message: t.importErrors[result.error],
        details: result.details,
      });
      return;
    }
    setPendingImport(result.theme);
  }

  function handleImportClick() {
    processImportText(importText);
  }

  async function handleImportFileChange(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;

    setImportError(null);
    setPendingImport(null);

    if (file.size > MAX_IMPORT_FILE_BYTES) {
      setImportError({ message: t.importErrors['too-large'] });
      return;
    }

    try {
      const text = await file.text();
      if (mountedRef.current) {
        processImportText(text);
      }
    } catch {
      if (mountedRef.current) {
        setImportError({ message: t.importErrors.unreadable });
      }
    }
  }

  async function handleSaveImportedTheme() {
    if (!pendingImport || savingImportRef.current) return;
    savingImportRef.current = true;
    setIsSavingImport(true);
    const themeToSave = pendingImport;
    const textAtSave = importText;
    setError(null);
    try {
      await saveTheme(themeToSave);
      if (mountedRef.current) {
        setPendingImport((current) => (current === themeToSave ? null : current));
        setImportText((current) => (current === textAtSave ? '' : current));
        setImportError(null);
      }
      await reloadThemes();
    } catch {
      if (mountedRef.current) setError(t.themes.actionError);
    } finally {
      savingImportRef.current = false;
      if (mountedRef.current) setIsSavingImport(false);
    }
  }

  const pendingImportHosts = pendingImport ? getImageHosts(pendingImport) : [];

  return (
    <section aria-labelledby={themesHeadingId} className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <h2
          ref={themesHeadingRef}
          id={themesHeadingId}
          tabIndex={-1}
          className="text-sm font-semibold text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-600 dark:text-slate-100"
        >
          {t.themes.heading}
        </h2>
        {onNew && (
          <button
            type="button"
            onClick={onNew}
            className="cursor-pointer rounded-md bg-sky-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-sky-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-600 focus-visible:ring-offset-1 dark:focus-visible:ring-offset-slate-900"
          >
            {t.themes.newTheme}
          </button>
        )}
      </div>

      {error && (
        <p
          role="alert"
          className="rounded-md border border-red-200 bg-red-50 px-2.5 py-2 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/60 dark:text-red-300"
        >
          {error}
        </p>
      )}

      {copiedThemeId && (
        <p
          role="status"
          className="rounded-md border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-xs text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/60 dark:text-emerald-300"
        >
          {t.themes.copied}
        </p>
      )}

      {copyFallback && (
        <div className="space-y-2 rounded-lg border border-amber-200 bg-amber-50 p-3 dark:border-amber-900/60 dark:bg-amber-950/50">
          <p role="alert" className="text-xs font-medium text-amber-900 dark:text-amber-200">
            {t.themes.copyFailed}
          </p>
          <div className="flex items-center gap-2">
            <label htmlFor={copyFallbackInputId} className="sr-only">
              {t.themes.copyFallbackLabel}
            </label>
            <input
              ref={copyFallbackInputRef}
              id={copyFallbackInputId}
              type="text"
              readOnly
              value={copyFallback.code}
              className="min-w-0 flex-1 rounded border border-amber-300 bg-white px-2 py-1 font-mono text-xs text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-600 dark:border-amber-700 dark:bg-slate-900 dark:text-slate-100"
            />
            <button
              type="button"
              onClick={() => setCopyFallback(null)}
              className="shrink-0 cursor-pointer rounded border border-slate-300 bg-white px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-600 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-200"
            >
              {t.themes.dismiss}
            </button>
          </div>
        </div>
      )}

      {pendingDelete && (
        <div
          role="alertdialog"
          aria-labelledby={deleteDialogTitleId}
          onKeyDown={(e) => {
            if (e.key === 'Escape') handleCancelDelete();
          }}
          className="space-y-3 rounded-lg border border-red-300 bg-red-50/90 p-3 dark:border-red-800 dark:bg-red-950/70"
        >
          <div>
            <h3 id={deleteDialogTitleId} className="text-xs font-semibold text-red-900 dark:text-red-100">
              {t.themes.deleteConfirmTitle}
            </h3>
            <p className="mt-1 text-xs text-red-800 dark:text-red-200">
              {pendingDelete.name} — {t.themes.deleteConfirmBody}
            </p>
          </div>
          <div className="flex items-center justify-end gap-2">
            <button
              ref={deleteCancelBtnRef}
              type="button"
              disabled={isDeleting}
              onClick={handleCancelDelete}
              className="cursor-pointer rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-800 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-600 disabled:cursor-not-allowed disabled:opacity-50 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100"
            >
              {t.themes.deleteCancel}
            </button>
            <button
              type="button"
              disabled={isDeleting}
              onClick={() => void handleConfirmDelete()}
              className="cursor-pointer rounded-md bg-red-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-red-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-600 focus-visible:ring-offset-1 disabled:cursor-not-allowed disabled:opacity-50 dark:focus-visible:ring-offset-slate-900"
            >
              {t.themes.deleteConfirmAction}
            </button>
          </div>
        </div>
      )}

      <ul className="space-y-2.5">
        {themes.map((theme) => {
          const isCurrent = theme.id === activeThemeId;
          const preset = isPreset(theme);
          return (
            <li
              key={theme.id}
              className={`space-y-2 rounded-lg border p-2.5 transition-colors ${
                isCurrent
                  ? 'border-sky-600 bg-sky-50/60 dark:border-sky-400 dark:bg-sky-950/30'
                  : 'border-slate-200 bg-slate-50/50 dark:border-slate-700 dark:bg-slate-800/50'
              }`}
            >
              <ThemeSwatch theme={theme} />

              <div className="flex items-center justify-between gap-2">
                <span className="truncate text-xs font-semibold text-slate-900 dark:text-slate-100">
                  {theme.name}
                </span>
                <div className="flex shrink-0 items-center gap-1">
                  {theme.font !== null && (
                    <span
                      title={t.themes.googleFontHint}
                      className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-medium text-amber-900 dark:bg-amber-900/50 dark:text-amber-100"
                    >
                      {t.themes.googleFontBadge}
                    </span>
                  )}
                  {preset && (
                    <span className="rounded bg-slate-200/80 px-1.5 py-0.5 text-[10px] font-medium text-slate-700 dark:bg-slate-700 dark:text-slate-300">
                      {t.themes.presetBadge}
                    </span>
                  )}
                  {isCurrent && (
                    <span className="rounded bg-sky-600 px-1.5 py-0.5 text-[10px] font-medium text-white dark:bg-sky-500">
                      {t.themes.currentBadge}
                    </span>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  aria-pressed={isCurrent}
                  onClick={() => void handleApply(theme.id)}
                  className={`cursor-pointer rounded border px-2 py-1 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-600 ${
                    isCurrent
                      ? 'border-sky-600 bg-sky-600 text-white dark:border-sky-500 dark:bg-sky-500'
                      : 'border-slate-300 bg-white text-slate-800 hover:bg-slate-100 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700'
                  }`}
                >
                  {isCurrent ? t.themes.applied : t.themes.apply}
                </button>
                <button
                  type="button"
                  disabled={isDuplicating}
                  onClick={() => void handleDuplicate(theme.id)}
                  className="cursor-pointer rounded border border-slate-300 bg-white px-2 py-1 text-xs font-medium text-slate-800 hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-600 disabled:cursor-not-allowed disabled:opacity-50 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700"
                >
                  {t.themes.duplicate}
                </button>
                {!preset && onEdit && (
                  <button
                    type="button"
                    onClick={() => onEdit(theme.id)}
                    className="cursor-pointer rounded border border-slate-300 bg-white px-2 py-1 text-xs font-medium text-slate-800 hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-600 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700"
                  >
                    {t.themes.edit}
                  </button>
                )}
                {!preset && (
                  <button
                    ref={(el) => {
                      deleteBtnRefs.current[theme.id] = el;
                    }}
                    type="button"
                    disabled={isDeleting}
                    onClick={() => setPendingDelete(theme)}
                    className="cursor-pointer rounded border border-red-300 bg-white px-2 py-1 text-xs font-medium text-red-700 hover:bg-red-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-600 disabled:cursor-not-allowed disabled:opacity-50 dark:border-red-800 dark:bg-slate-800 dark:text-red-300 dark:hover:bg-red-950/60"
                  >
                    {t.themes.delete}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => handleExportFile(theme)}
                  className="cursor-pointer rounded border border-slate-300 bg-white px-2 py-1 text-xs font-medium text-slate-800 hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-600 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700"
                >
                  {t.themes.exportFile}
                </button>
                <button
                  type="button"
                  onClick={() => void handleCopyCode(theme)}
                  className="cursor-pointer rounded border border-slate-300 bg-white px-2 py-1 text-xs font-medium text-slate-800 hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-600 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700"
                >
                  {t.themes.copyCode}
                </button>
              </div>
            </li>
          );
        })}
      </ul>

      <section
        aria-labelledby={importHeadingId}
        className="space-y-3 rounded-lg border border-slate-200 bg-slate-50/50 p-3 dark:border-slate-700 dark:bg-slate-800/50"
      >
        <h3 id={importHeadingId} className="text-xs font-semibold text-slate-900 dark:text-slate-100">
          {t.themes.importHeading}
        </h3>

        <div className="space-y-1.5">
          <label
            htmlFor={importTextareaId}
            className="block text-xs font-medium text-slate-700 dark:text-slate-300"
          >
            {t.themes.importTextareaLabel}
          </label>
          <textarea
            id={importTextareaId}
            rows={3}
            value={importText}
            onChange={(e) => setImportText(e.target.value)}
            placeholder={t.themes.importPlaceholder}
            className="w-full rounded-md border border-slate-300 bg-white p-2 font-mono text-xs text-slate-900 placeholder:text-slate-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-600 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100"
          />
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleImportClick}
              className="cursor-pointer rounded-md bg-sky-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-sky-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-600 focus-visible:ring-offset-1 dark:focus-visible:ring-offset-slate-900"
            >
              {t.themes.importButton}
            </button>

            <label
              htmlFor={importFileId}
              className="cursor-pointer rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-100 focus-within:ring-2 focus-within:ring-sky-600 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700"
            >
              {t.themes.importFileLabel}
              <input
                id={importFileId}
                type="file"
                accept=".json,application/json"
                onChange={(e) => void handleImportFileChange(e)}
                className="sr-only"
              />
            </label>
          </div>
        </div>

        {importError && (
          <div
            role="alert"
            className="rounded-md border border-red-200 bg-red-50 px-2.5 py-2 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/60 dark:text-red-300"
          >
            <p className="font-medium">{importError.message}</p>
            {importError.details && importError.details.length > 0 && (
              <p className="mt-1 text-[11px] opacity-85">{importError.details.join('; ')}</p>
            )}
          </div>
        )}

        {pendingImport && (
          <div className="space-y-2.5 rounded-md border border-sky-300 bg-white p-2.5 dark:border-sky-700 dark:bg-slate-900">
            <h4
              ref={importConfirmHeadingRef}
              tabIndex={-1}
              className="text-xs font-semibold text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-600 dark:text-slate-100"
            >
              {t.themes.importConfirmHeading}
            </h4>
            <p className="text-xs font-medium text-slate-800 dark:text-slate-200">{pendingImport.name}</p>
            <ThemeSwatch theme={pendingImport} />
            {pendingImportHosts.length > 0 && (
              <p className="text-[11px] text-amber-800 dark:text-amber-300">
                {t.themes.importConfirmImagesWarning} {pendingImportHosts.join(', ')}
              </p>
            )}
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={isSavingImport}
                onClick={() => setPendingImport(null)}
                className="cursor-pointer rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-800 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-600 disabled:cursor-not-allowed disabled:opacity-50 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100"
              >
                {t.themes.importCancel}
              </button>
              <button
                type="button"
                disabled={isSavingImport}
                onClick={() => void handleSaveImportedTheme()}
                className="cursor-pointer rounded-md bg-sky-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-sky-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-600 focus-visible:ring-offset-1 disabled:cursor-not-allowed disabled:opacity-50 dark:focus-visible:ring-offset-slate-900"
              >
                {t.themes.importSave}
              </button>
            </div>
          </div>
        )}
      </section>
    </section>
  );
}
