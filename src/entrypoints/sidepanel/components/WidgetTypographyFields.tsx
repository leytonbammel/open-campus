import { t } from '@/lib/strings';
import { FONTS, SYSTEM_FONTS } from '@/lib/themes/fonts';

interface WidgetTypographyFieldsProps {
  fontId: string;
  fontSizeId: string;
  fontLabel: string;
  fontSizeLabel: string;
  font: string | null;
  fontSizeValue: string;
  fontSizeMin: number;
  fontSizeMax: number;
  onFontChange: (font: string | null) => void;
  onFontSizeChange: (raw: string) => void;
  onFontSizeBlur: () => void;
}

export default function WidgetTypographyFields({
  fontId,
  fontSizeId,
  fontLabel,
  fontSizeLabel,
  font,
  fontSizeValue,
  fontSizeMin,
  fontSizeMax,
  onFontChange,
  onFontSizeChange,
  onFontSizeBlur,
}: WidgetTypographyFieldsProps) {
  return (
    <>
      <div className="flex items-center justify-between gap-3 pt-1">
        <label htmlFor={fontId} className="text-xs font-medium text-slate-700 dark:text-slate-300">
          {fontLabel}
        </label>
        <select
          id={fontId}
          value={font ?? ''}
          onChange={(e) => onFontChange(e.target.value || null)}
          className="max-w-[11rem] rounded-md border border-slate-300 bg-white px-2 py-1 text-xs text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-600 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100"
        >
          <option value="">{t.fonts.matchTheme}</option>
          <optgroup label={t.fonts.systemGroup}>
            {SYSTEM_FONTS.map((f) => (
              <option key={f.id} value={f.id}>
                {t.fonts.systemLabels[f.id]}
              </option>
            ))}
          </optgroup>
          <optgroup label={t.fonts.googleGroup}>
            {FONTS.map((f) => (
              <option key={f.name} value={f.name}>
                {f.name}
              </option>
            ))}
          </optgroup>
        </select>
      </div>

      <div className="flex items-center justify-between gap-3">
        <label
          htmlFor={fontSizeId}
          className="text-xs font-medium text-slate-700 dark:text-slate-300"
        >
          {fontSizeLabel}
        </label>
        <input
          id={fontSizeId}
          type="number"
          min={fontSizeMin}
          max={fontSizeMax}
          value={fontSizeValue}
          onChange={(e) => onFontSizeChange(e.target.value)}
          onBlur={onFontSizeBlur}
          className="w-16 rounded-md border border-slate-300 bg-white px-2 py-1 text-right text-xs text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-600 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100"
        />
      </div>
    </>
  );
}
