import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { endPreview, sendPreview } from '@/lib/preview';
import { getSettings } from '@/lib/storage/settings';
import { copyName, getTheme, listThemes, saveTheme } from '@/lib/storage/themes-store';
import { t } from '@/lib/strings';
import { resolveSlot } from '@/lib/themes/dark-mode';
import { FONTS } from '@/lib/themes/fonts';
import { DEFAULT_DARK_ID, DEFAULT_LIGHT_ID, PRESETS } from '@/lib/themes/presets';
import {
  isHexColor,
  LIST_MAX,
  NAME_MAX,
  validateTheme,
  type SidebarStyle,
  type Theme,
  type ThemeColors,
} from '@/lib/themes/schema';

export interface ThemeEditorProps {
  initialTheme: Theme;
  isNew?: boolean;
  onClose: () => void;
}

const PREVIEW_DEBOUNCE_MS = 150;

const COLOR_KEYS: readonly (keyof ThemeColors)[] = [
  'bg0',
  'bg1',
  'bg2',
  'text0',
  'text1',
  'text2',
  'links',
  'borders',
  'sidebar',
  'sidebarText',
];

export async function createNewThemeDraft(
  now: Date = new Date(),
  prefersDark: boolean = globalThis.matchMedia?.('(prefers-color-scheme: dark)').matches ?? false,
): Promise<Theme> {
  const [settings, themes] = await Promise.all([getSettings(), listThemes()]);
  const slot = resolveSlot(settings.darkMode, settings.darkSchedule, now, prefersDark);
  const activeId = slot === 'dark' ? settings.darkThemeId : settings.lightThemeId;
  const fallbackId = slot === 'dark' ? DEFAULT_DARK_ID : DEFAULT_LIGHT_ID;
  const source = (await getTheme(activeId)) ?? (await getTheme(fallbackId)) ?? PRESETS[0]!;
  const taken = new Set(themes.map((th) => th.name.toLowerCase()));
  return {
    ...structuredClone(source),
    id: `user:${crypto.randomUUID()}`,
    name: copyName(source.name, taken),
  };
}

function mapValidationErrors(errors: readonly string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const entry of errors) {
    const sep = entry.indexOf(':');
    const path = sep === -1 ? entry : entry.slice(0, sep).trim();
    if (path === 'name') {
      out.name = t.editor.errors.name;
    } else if (
      path.startsWith('colors.') ||
      path === 'sidebarStyle.from' ||
      path === 'sidebarStyle.to' ||
      /^cardPalette\.\d+$/.test(path)
    ) {
      out[path] = t.editor.errors.hexColor;
    } else if (path === 'sidebarStyle.url' || /^cardImages\.\d+$/.test(path)) {
      out[path] = t.editor.errors.imageUrl;
    } else if (path === 'font') {
      out.font = t.editor.errors.font;
    } else if (path === 'cardPalette' || path === 'cardImages') {
      out[path] = t.editor.errors.listLimit;
    } else if (!out._form) {
      out._form = t.editor.errors.generic;
    }
  }
  return out;
}

interface ColorFieldProps {
  id: string;
  label: string;
  value: string;
  error?: string;
  onChange: (next: string) => void;
}

function ColorField({ id, label, value, error, onChange }: ColorFieldProps) {
  const errorId = `${id}-error`;
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between gap-2">
        <label htmlFor={id} className="text-xs font-medium text-slate-700 dark:text-slate-300">
          {label}
        </label>
        <div className="flex items-center gap-1.5">
          <input
            type="color"
            aria-label={`${label} ${t.editor.colorPickerSuffix}`}
            value={isHexColor(value) ? value : '#000000'}
            onChange={(e) => onChange(e.target.value)}
            className="h-6 w-7 cursor-pointer rounded border border-slate-300 bg-transparent p-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-600 dark:border-slate-600"
          />
          <input
            id={id}
            type="text"
            value={value}
            onChange={(e) => onChange(e.target.value)}
            aria-invalid={error ? 'true' : undefined}
            aria-describedby={error ? errorId : undefined}
            className={`w-22 rounded border bg-white px-1.5 py-0.5 font-mono text-xs text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-600 dark:bg-slate-900 dark:text-slate-100 ${
              error ? 'border-red-500 dark:border-red-400' : 'border-slate-300 dark:border-slate-600'
            }`}
          />
        </div>
      </div>
      {error && (
        <p id={errorId} role="alert" className="text-[11px] text-red-700 dark:text-red-300">
          {error}
        </p>
      )}
    </div>
  );
}

export default function ThemeEditor({ initialTheme, isNew = false, onClose }: ThemeEditorProps) {
  const [draft, setDraft] = useState<Theme>(() => structuredClone(initialTheme));
  const [savedGradient, setSavedGradient] = useState<{ from: string; to: string }>(() =>
    initialTheme.sidebarStyle.kind === 'gradient'
      ? { from: initialTheme.sidebarStyle.from, to: initialTheme.sidebarStyle.to }
      : { from: initialTheme.colors.sidebar, to: initialTheme.colors.bg2 },
  );
  const [savedImageUrl, setSavedImageUrl] = useState<string>(() =>
    initialTheme.sidebarStyle.kind === 'image' ? initialTheme.sidebarStyle.url : '',
  );
  const [saveError, setSaveError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  const baseId = useId();
  const mountedRef = useRef(true);
  const dirtyRef = useRef(false);
  const savingRef = useRef(false);
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const validation = useMemo(() => validateTheme(draft), [draft]);
  const fieldErrors = useMemo(
    () => (validation.ok ? {} : mapValidationErrors(validation.errors)),
    [validation],
  );

  function cancelPendingPreview() {
    if (debounceTimerRef.current !== null) {
      clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
  }

  function updateDraft(updater: (prev: Theme) => Theme) {
    if (savingRef.current) return;
    dirtyRef.current = true;
    setSaveError(null);
    setDraft(updater);
  }

  useEffect(() => {
    if (!dirtyRef.current) return;
    cancelPendingPreview();
    if (!validation.ok) return;
    const validTheme = validation.theme;
    debounceTimerRef.current = setTimeout(() => {
      debounceTimerRef.current = null;
      void sendPreview(validTheme);
    }, PREVIEW_DEBOUNCE_MS);
  }, [validation]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      cancelPendingPreview();
      void endPreview();
    };
  }, []);

  function handleColorChange(key: keyof ThemeColors, value: string) {
    updateDraft((prev) => ({
      ...prev,
      colors: { ...prev.colors, [key]: value },
    }));
  }

  function handleSidebarKindChange(kind: SidebarStyle['kind']) {
    updateDraft((prev) => {
      if (kind === 'solid') {
        return { ...prev, sidebarStyle: { kind: 'solid' } };
      }
      if (kind === 'gradient') {
        return { ...prev, sidebarStyle: { kind: 'gradient', from: savedGradient.from, to: savedGradient.to } };
      }
      return { ...prev, sidebarStyle: { kind: 'image', url: savedImageUrl } };
    });
  }

  function handleGradientChange(field: 'from' | 'to', value: string) {
    setSavedGradient((prev) => ({ ...prev, [field]: value }));
    updateDraft((prev) => {
      const current =
        prev.sidebarStyle.kind === 'gradient'
          ? prev.sidebarStyle
          : { kind: 'gradient' as const, from: savedGradient.from, to: savedGradient.to };
      return { ...prev, sidebarStyle: { ...current, [field]: value } };
    });
  }

  function handleSidebarImageChange(url: string) {
    setSavedImageUrl(url);
    updateDraft((prev) => ({ ...prev, sidebarStyle: { kind: 'image', url } }));
  }

  function handleAddPaletteColor() {
    if (draft.cardPalette.length >= LIST_MAX) return;
    const nextColor = isHexColor(draft.colors.links) ? draft.colors.links : '#3b82f6';
    updateDraft((prev) =>
      prev.cardPalette.length >= LIST_MAX
        ? prev
        : { ...prev, cardPalette: [...prev.cardPalette, nextColor] },
    );
  }

  function handlePaletteChange(index: number, value: string) {
    updateDraft((prev) => {
      const next = [...prev.cardPalette];
      next[index] = value;
      return { ...prev, cardPalette: next };
    });
  }

  function handlePaletteMove(index: number, delta: -1 | 1) {
    updateDraft((prev) => {
      const target = index + delta;
      if (target < 0 || target >= prev.cardPalette.length) return prev;
      const next = [...prev.cardPalette];
      const item = next[index]!;
      next[index] = next[target]!;
      next[target] = item;
      return { ...prev, cardPalette: next };
    });
  }

  function handlePaletteRemove(index: number) {
    updateDraft((prev) => ({
      ...prev,
      cardPalette: prev.cardPalette.filter((_, i) => i !== index),
    }));
  }

  function handleAddCardImage() {
    if (draft.cardImages.length >= LIST_MAX) return;
    updateDraft((prev) =>
      prev.cardImages.length >= LIST_MAX ? prev : { ...prev, cardImages: [...prev.cardImages, ''] },
    );
  }

  function handleCardImageChange(index: number, value: string) {
    updateDraft((prev) => {
      const next = [...prev.cardImages];
      next[index] = value;
      return { ...prev, cardImages: next };
    });
  }

  function handleCardImageRemove(index: number) {
    updateDraft((prev) => ({
      ...prev,
      cardImages: prev.cardImages.filter((_, i) => i !== index),
    }));
  }

  async function handleSave() {
    if (!validation.ok || savingRef.current) return;
    cancelPendingPreview();
    savingRef.current = true;
    setIsSaving(true);
    setSaveError(null);
    try {
      await saveTheme(validation.theme);
      await endPreview();
      if (mountedRef.current) {
        onClose();
      }
    } catch {
      if (mountedRef.current) {
        setSaveError(t.editor.saveError);
      }
    } finally {
      savingRef.current = false;
      if (mountedRef.current) {
        setIsSaving(false);
      }
    }
  }

  function handleCancel() {
    if (savingRef.current) return;
    cancelPendingPreview();
    void endPreview();
    onClose();
  }

  const headingId = `${baseId}-heading`;
  const nameId = `${baseId}-name`;
  const nameErrorId = `${baseId}-name-error`;
  const sidebarUrlId = `${baseId}-sidebar-url`;
  const sidebarUrlErrorId = `${baseId}-sidebar-url-error`;
  const fontId = `${baseId}-font`;
  const fontErrorId = `${baseId}-font-error`;

  return (
    <form
      aria-labelledby={headingId}
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        void handleSave();
      }}
      className="space-y-4"
    >
      <div className="flex items-center justify-between gap-2">
        <h2 id={headingId} className="text-sm font-semibold text-slate-900 dark:text-slate-100">
          {isNew ? t.editor.headingNew : t.editor.headingEdit}
        </h2>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            disabled={isSaving}
            onClick={handleCancel}
            className="cursor-pointer rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-800 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-600 disabled:cursor-not-allowed disabled:opacity-50 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100"
          >
            {t.editor.cancel}
          </button>
          <button
            type="submit"
            disabled={!validation.ok || isSaving}
            className="cursor-pointer rounded-md bg-sky-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-sky-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-600 focus-visible:ring-offset-1 disabled:cursor-not-allowed disabled:opacity-50 dark:focus-visible:ring-offset-slate-900"
          >
            {isSaving ? t.editor.saving : t.editor.save}
          </button>
        </div>
      </div>

      {(saveError || fieldErrors._form) && (
        <p
          role="alert"
          className="rounded-md border border-red-200 bg-red-50 px-2.5 py-2 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/60 dark:text-red-300"
        >
          {saveError ?? fieldErrors._form}
        </p>
      )}

      <fieldset disabled={isSaving} className="space-y-4">
        {/* Name */}
        <div className="space-y-1">
          <label htmlFor={nameId} className="block text-xs font-medium text-slate-700 dark:text-slate-300">
            {t.editor.nameLabel}
          </label>
          <input
            id={nameId}
            type="text"
            maxLength={NAME_MAX}
            value={draft.name}
            placeholder={t.editor.namePlaceholder}
            onChange={(e) => updateDraft((prev) => ({ ...prev, name: e.target.value }))}
            aria-invalid={fieldErrors.name ? 'true' : undefined}
            aria-describedby={fieldErrors.name ? nameErrorId : undefined}
            className={`w-full rounded-md border bg-white px-2 py-1 text-xs text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-600 dark:bg-slate-900 dark:text-slate-100 ${
              fieldErrors.name ? 'border-red-500 dark:border-red-400' : 'border-slate-300 dark:border-slate-600'
            }`}
          />
          {fieldErrors.name && (
            <p id={nameErrorId} role="alert" className="text-[11px] text-red-700 dark:text-red-300">
              {fieldErrors.name}
            </p>
          )}
        </div>

        {/* Light / Dark */}
        <fieldset className="space-y-1.5">
          <legend className="text-xs font-medium text-slate-700 dark:text-slate-300">
            {t.editor.appearanceLabel}
          </legend>
          <div className="flex gap-3">
            <label className="flex cursor-pointer items-center gap-1.5 text-xs text-slate-800 dark:text-slate-200">
              <input
                type="radio"
                name={`${baseId}-appearance`}
                checked={!draft.dark}
                onChange={() => updateDraft((prev) => ({ ...prev, dark: false }))}
              />
              {t.editor.light}
            </label>
            <label className="flex cursor-pointer items-center gap-1.5 text-xs text-slate-800 dark:text-slate-200">
              <input
                type="radio"
                name={`${baseId}-appearance`}
                checked={draft.dark}
                onChange={() => updateDraft((prev) => ({ ...prev, dark: true }))}
              />
              {t.editor.dark}
            </label>
          </div>
        </fieldset>

        {/* 10 Colors */}
        <fieldset className="space-y-2 rounded-lg border border-slate-200 bg-slate-50/50 p-2.5 dark:border-slate-700 dark:bg-slate-800/50">
          <legend className="px-1 text-xs font-semibold text-slate-900 dark:text-slate-100">
            {t.editor.colorsHeading}
          </legend>
          {COLOR_KEYS.map((key) => (
            <ColorField
              key={key}
              id={`${baseId}-color-${key}`}
              label={t.editor.colorLabels[key]}
              value={draft.colors[key]}
              error={fieldErrors[`colors.${key}`]}
              onChange={(val) => handleColorChange(key, val)}
            />
          ))}
        </fieldset>

        {/* Sidebar style */}
        <fieldset className="space-y-2 rounded-lg border border-slate-200 bg-slate-50/50 p-2.5 dark:border-slate-700 dark:bg-slate-800/50">
          <legend className="px-1 text-xs font-semibold text-slate-900 dark:text-slate-100">
            {t.editor.sidebarHeading}
          </legend>
          <div className="flex flex-wrap gap-3">
            {(
              [
                ['solid', t.editor.sidebarSolid],
                ['gradient', t.editor.sidebarGradient],
                ['image', t.editor.sidebarImage],
              ] as const
            ).map(([kind, label]) => (
              <label
                key={kind}
                className="flex cursor-pointer items-center gap-1.5 text-xs text-slate-800 dark:text-slate-200"
              >
                <input
                  type="radio"
                  name={`${baseId}-sidebar-kind`}
                  checked={draft.sidebarStyle.kind === kind}
                  onChange={() => handleSidebarKindChange(kind)}
                />
                {label}
              </label>
            ))}
          </div>

          {draft.sidebarStyle.kind === 'gradient' && (
            <div className="space-y-2 pt-1">
              <ColorField
                id={`${baseId}-sidebar-from`}
                label={t.editor.sidebarFrom}
                value={draft.sidebarStyle.from}
                error={fieldErrors['sidebarStyle.from']}
                onChange={(val) => handleGradientChange('from', val)}
              />
              <ColorField
                id={`${baseId}-sidebar-to`}
                label={t.editor.sidebarTo}
                value={draft.sidebarStyle.to}
                error={fieldErrors['sidebarStyle.to']}
                onChange={(val) => handleGradientChange('to', val)}
              />
            </div>
          )}

          {draft.sidebarStyle.kind === 'image' && (
            <div className="space-y-1 pt-1">
              <label
                htmlFor={sidebarUrlId}
                className="block text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                {t.editor.sidebarImageUrl}
              </label>
              <input
                id={sidebarUrlId}
                type="text"
                value={draft.sidebarStyle.url}
                placeholder={t.editor.sidebarImagePlaceholder}
                onChange={(e) => handleSidebarImageChange(e.target.value)}
                aria-invalid={fieldErrors['sidebarStyle.url'] ? 'true' : undefined}
                aria-describedby={fieldErrors['sidebarStyle.url'] ? sidebarUrlErrorId : undefined}
                className={`w-full rounded border bg-white px-2 py-1 font-mono text-xs text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-600 dark:bg-slate-900 dark:text-slate-100 ${
                  fieldErrors['sidebarStyle.url']
                    ? 'border-red-500 dark:border-red-400'
                    : 'border-slate-300 dark:border-slate-600'
                }`}
              />
              {fieldErrors['sidebarStyle.url'] && (
                <p id={sidebarUrlErrorId} role="alert" className="text-[11px] text-red-700 dark:text-red-300">
                  {fieldErrors['sidebarStyle.url']}
                </p>
              )}
            </div>
          )}
        </fieldset>

        {/* Font */}
        <div className="space-y-1">
          <label htmlFor={fontId} className="block text-xs font-medium text-slate-700 dark:text-slate-300">
            {t.editor.fontLabel}
          </label>
          <select
            id={fontId}
            value={draft.font ?? ''}
            onChange={(e) => updateDraft((prev) => ({ ...prev, font: e.target.value || null }))}
            aria-invalid={fieldErrors.font ? 'true' : undefined}
            aria-describedby={fieldErrors.font ? fontErrorId : undefined}
            className="w-full rounded-md border border-slate-300 bg-white px-2 py-1 text-xs text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-600 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100"
          >
            <option value="">{t.editor.fontNone}</option>
            {FONTS.map((f) => (
              <option key={f.name} value={f.name}>
                {f.name}
              </option>
            ))}
          </select>
          {fieldErrors.font && (
            <p id={fontErrorId} role="alert" className="text-[11px] text-red-700 dark:text-red-300">
              {fieldErrors.font}
            </p>
          )}
        </div>

        {/* Card palette */}
        <fieldset className="space-y-2 rounded-lg border border-slate-200 bg-slate-50/50 p-2.5 dark:border-slate-700 dark:bg-slate-800/50">
          <legend className="px-1 text-xs font-semibold text-slate-900 dark:text-slate-100">
            {t.editor.cardPaletteHeading}
          </legend>

          {fieldErrors.cardPalette && (
            <p role="alert" className="text-[11px] text-red-700 dark:text-red-300">
              {fieldErrors.cardPalette}
            </p>
          )}

          {draft.cardPalette.length === 0 ? (
            <p className="text-xs text-slate-600 dark:text-slate-400">{t.editor.cardPaletteEmpty}</p>
          ) : (
            <ul className="space-y-2">
              {draft.cardPalette.map((color, index) => {
                const itemLabel = `${t.editor.cardPaletteItemLabel} ${index + 1}`;
                const itemId = `${baseId}-palette-${index}`;
                const itemErr = fieldErrors[`cardPalette.${index}`];
                const itemErrId = `${itemId}-error`;
                return (
                  <li key={index} className="space-y-1">
                    <div className="flex items-center gap-1.5">
                      <label htmlFor={itemId} className="sr-only">
                        {itemLabel}
                      </label>
                      <input
                        type="color"
                        aria-label={`${itemLabel} ${t.editor.colorPickerSuffix}`}
                        value={isHexColor(color) ? color : '#000000'}
                        onChange={(e) => handlePaletteChange(index, e.target.value)}
                        className="h-6 w-7 shrink-0 cursor-pointer rounded border border-slate-300 bg-transparent p-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-600 dark:border-slate-600"
                      />
                      <input
                        id={itemId}
                        type="text"
                        value={color}
                        onChange={(e) => handlePaletteChange(index, e.target.value)}
                        aria-invalid={itemErr ? 'true' : undefined}
                        aria-describedby={itemErr ? itemErrId : undefined}
                        className={`min-w-0 flex-1 rounded border bg-white px-1.5 py-0.5 font-mono text-xs text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-600 dark:bg-slate-900 dark:text-slate-100 ${
                          itemErr ? 'border-red-500 dark:border-red-400' : 'border-slate-300 dark:border-slate-600'
                        }`}
                      />
                      <button
                        type="button"
                        disabled={index === 0}
                        aria-label={`${t.editor.moveUp} ${itemLabel}`}
                        onClick={() => handlePaletteMove(index, -1)}
                        className="cursor-pointer rounded border border-slate-300 bg-white px-1.5 py-0.5 text-[11px] font-medium text-slate-700 hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-600 disabled:cursor-not-allowed disabled:opacity-40 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-200"
                      >
                        ↑
                      </button>
                      <button
                        type="button"
                        disabled={index === draft.cardPalette.length - 1}
                        aria-label={`${t.editor.moveDown} ${itemLabel}`}
                        onClick={() => handlePaletteMove(index, 1)}
                        className="cursor-pointer rounded border border-slate-300 bg-white px-1.5 py-0.5 text-[11px] font-medium text-slate-700 hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-600 disabled:cursor-not-allowed disabled:opacity-40 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-200"
                      >
                        ↓
                      </button>
                      <button
                        type="button"
                        aria-label={`${t.editor.remove} ${itemLabel}`}
                        onClick={() => handlePaletteRemove(index)}
                        className="cursor-pointer rounded border border-red-300 bg-white px-1.5 py-0.5 text-[11px] font-medium text-red-700 hover:bg-red-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-600 dark:border-red-800 dark:bg-slate-800 dark:text-red-300"
                      >
                        {t.editor.remove}
                      </button>
                    </div>
                    {itemErr && (
                      <p id={itemErrId} role="alert" className="text-[11px] text-red-700 dark:text-red-300">
                        {itemErr}
                      </p>
                    )}
                  </li>
                );
              })}
            </ul>
          )}

          <button
            type="button"
            disabled={draft.cardPalette.length >= LIST_MAX}
            onClick={handleAddPaletteColor}
            className="cursor-pointer rounded border border-slate-300 bg-white px-2 py-1 text-xs font-medium text-slate-800 hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-600 disabled:cursor-not-allowed disabled:opacity-50 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100"
          >
            {t.editor.addColor}
          </button>
        </fieldset>

        {/* Card image URLs */}
        <fieldset className="space-y-2 rounded-lg border border-slate-200 bg-slate-50/50 p-2.5 dark:border-slate-700 dark:bg-slate-800/50">
          <legend className="px-1 text-xs font-semibold text-slate-900 dark:text-slate-100">
            {t.editor.cardImagesHeading}
          </legend>

          {fieldErrors.cardImages && (
            <p role="alert" className="text-[11px] text-red-700 dark:text-red-300">
              {fieldErrors.cardImages}
            </p>
          )}

          {draft.cardImages.length === 0 ? (
            <p className="text-xs text-slate-600 dark:text-slate-400">{t.editor.cardImagesEmpty}</p>
          ) : (
            <ul className="space-y-2">
              {draft.cardImages.map((url, index) => {
                const itemLabel = `${t.editor.cardImageItemLabel} ${index + 1}`;
                const itemId = `${baseId}-card-img-${index}`;
                const itemErr = fieldErrors[`cardImages.${index}`];
                const itemErrId = `${itemId}-error`;
                return (
                  <li key={index} className="space-y-1">
                    <div className="flex items-center gap-1.5">
                      <label htmlFor={itemId} className="sr-only">
                        {itemLabel}
                      </label>
                      <input
                        id={itemId}
                        type="text"
                        value={url}
                        placeholder={t.editor.cardImagePlaceholder}
                        onChange={(e) => handleCardImageChange(index, e.target.value)}
                        aria-invalid={itemErr ? 'true' : undefined}
                        aria-describedby={itemErr ? itemErrId : undefined}
                        className={`min-w-0 flex-1 rounded border bg-white px-1.5 py-0.5 font-mono text-xs text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-600 dark:bg-slate-900 dark:text-slate-100 ${
                          itemErr ? 'border-red-500 dark:border-red-400' : 'border-slate-300 dark:border-slate-600'
                        }`}
                      />
                      <button
                        type="button"
                        aria-label={`${t.editor.remove} ${itemLabel}`}
                        onClick={() => handleCardImageRemove(index)}
                        className="cursor-pointer rounded border border-red-300 bg-white px-1.5 py-0.5 text-[11px] font-medium text-red-700 hover:bg-red-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-600 dark:border-red-800 dark:bg-slate-800 dark:text-red-300"
                      >
                        {t.editor.remove}
                      </button>
                    </div>
                    {itemErr && (
                      <p id={itemErrId} role="alert" className="text-[11px] text-red-700 dark:text-red-300">
                        {itemErr}
                      </p>
                    )}
                  </li>
                );
              })}
            </ul>
          )}

          <button
            type="button"
            disabled={draft.cardImages.length >= LIST_MAX}
            onClick={handleAddCardImage}
            className="cursor-pointer rounded border border-slate-300 bg-white px-2 py-1 text-xs font-medium text-slate-800 hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-600 disabled:cursor-not-allowed disabled:opacity-50 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100"
          >
            {t.editor.addImage}
          </button>
        </fieldset>
      </fieldset>
    </form>
  );
}
