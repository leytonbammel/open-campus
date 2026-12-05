import type { CardSettings } from '../../lib/storage/settings';
import { isHexColor, isSafeImageUrl } from '../../lib/themes/schema';
import type { ResolvedTheme } from '../../lib/themes/theme-cache';
import type { CardRef } from './card-dom';

export interface CardLook {
  color: string | null;
  image: string | null;
}

const COLOR_VAR = '--oc-card-color';
const IMAGE_VAR = '--oc-card-image';

const CLASS_COLORED = 'oc-card-colored';
const CLASS_HAS_IMAGE = 'oc-card-has-image';
const CLASS_GRADIENT = 'oc-card-gradient';
const CLASS_NO_OVERLAY = 'oc-card-no-overlay';

const CLASS_CONDENSED = 'oc-cards-condensed';
const CLASS_FULL_WIDTH = 'oc-dashboard-full';

function pickFromList(
  list: readonly string[] | undefined,
  index: number,
  isValid: (s: unknown) => s is string,
): string | null {
  if (!list || list.length === 0) return null;
  const wrapped = ((index % list.length) + list.length) % list.length;
  const candidate = list[wrapped];
  return isValid(candidate) ? candidate : null;
}

export function computeCardLook(
  card: CardRef,
  cs: CardSettings,
  theme: ResolvedTheme | null,
): CardLook {
  const customColor = cs.perCardColors[card.courseId];
  const color = isHexColor(customColor)
    ? customColor
    : cs.useThemePalette
      ? pickFromList(theme?.cardPalette, card.index, isHexColor)
      : null;

  const customImage = cs.perCardImages[card.courseId];
  const image = isSafeImageUrl(customImage)
    ? customImage
    : cs.useThemeImages
      ? pickFromList(theme?.cardImages, card.index, isSafeImageUrl)
      : null;

  return { color, image };
}

export function applyCardLook(card: CardRef, look: CardLook, cs: CardSettings): void {
  const { el } = card;
  const color = isHexColor(look.color) ? look.color : null;
  const image = isSafeImageUrl(look.image) ? look.image : null;

  if (color === null && image === null) {
    el.style.removeProperty(COLOR_VAR);
    el.style.removeProperty(IMAGE_VAR);
    el.classList.remove(CLASS_COLORED, CLASS_HAS_IMAGE, CLASS_GRADIENT, CLASS_NO_OVERLAY);
    return;
  }

  if (color !== null) {
    el.style.setProperty(COLOR_VAR, color);
    el.classList.add(CLASS_COLORED);
  } else {
    el.style.removeProperty(COLOR_VAR);
    el.classList.remove(CLASS_COLORED);
  }

  if (image !== null) {
    el.style.setProperty(IMAGE_VAR, `url("${image}")`);
    el.classList.add(CLASS_HAS_IMAGE);
  } else {
    el.style.removeProperty(IMAGE_VAR);
    el.classList.remove(CLASS_HAS_IMAGE);
  }

  el.classList.toggle(CLASS_GRADIENT, cs.gradient);
  el.classList.toggle(CLASS_NO_OVERLAY, cs.hideOverlay);
}

export function applyDashboardLayout(doc: Document, cs: CardSettings): void {
  const root = doc.documentElement;
  if (!root) return;
  root.classList.toggle(CLASS_CONDENSED, cs.condensed);
  root.classList.toggle(CLASS_FULL_WIDTH, cs.fullWidth);
}
