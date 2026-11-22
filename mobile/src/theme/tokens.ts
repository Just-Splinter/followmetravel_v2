/**
 * Follow Me tokens (spec §6). Light: white page, warm stone plates, ink actions, orange for
 * signals only. Dark is designed, not inverted: warm near-black paper, plates one step up,
 * orange lifted so it keeps AA contrast on the dark paper, state colours re-tuned per surface.
 */
export const light = {
  isDark: false,
  /** Page background. */
  bg: '#FFFFFF',
  /** Tonal plates (groups of rows), chips, secondary buttons. */
  plate: '#F5F5F4',
  /** A surface inside a plate (avatar, icon disc, progress track). */
  inset: '#FFFFFF',
  /** Floating surfaces: sheets, dock. */
  elevated: '#FFFFFF',
  text: '#1B1713',
  textSoft: '#4A433C',
  muted: '#6B6259',
  faint: 'rgba(27,23,19,0.30)',
  hairline: 'rgba(27,23,19,0.08)',
  border: 'rgba(27,23,19,0.14)',
  /** The main action colour (one per screen). */
  ink: '#1B1713',
  onInk: '#FFFFFF',
  onInkSoft: '#F2EDE3',
  /** Orange fill: + button, progress, "new" dots, active tab. Never small text. */
  brand: '#F9871D',
  /** Orange for links, key figures, badges (white text on it: 4.6:1). */
  brandText: '#B85B05',
  onBrandText: '#FFFFFF',
  /** Background of what is new or waits for someone. */
  brandSoft: '#FFF2E5',
  green: '#15803D',
  greenSoft: '#F0FDF4',
  amber: '#92400E',
  amberSoft: '#FFFBEB',
  red: '#B91C1C',
  redSoft: '#FEF2F2',
  blue: '#1D4ED8',
  blueSoft: '#EFF6FF',
  /** The KPI hero card. */
  hero: '#1B1713',
  onHero: '#FFFFFF',
  onHeroSoft: '#F2EDE3',
  heroTrack: 'rgba(255,255,255,0.16)',
  heroChip: 'rgba(255,255,255,0.14)',
  overlay: 'rgba(27,23,19,0.55)',
  shadow: '#1B1713',
  dock: 'rgba(255,255,255,0.86)',
  dockBorder: 'rgba(27,23,19,0.08)',
  banner: '#1B1713',
  onBanner: '#FFFFFF',
};

export type Theme = typeof light;

export const dark: Theme = {
  isDark: true,
  bg: '#14110E',
  plate: '#201B17',
  inset: '#2A241F',
  elevated: '#231E19',
  text: '#F5EFE6',
  textSoft: '#D9D0C5',
  muted: '#A99E92',
  faint: 'rgba(245,239,230,0.32)',
  hairline: 'rgba(245,239,230,0.09)',
  border: 'rgba(245,239,230,0.16)',
  ink: '#F5EFE6',
  onInk: '#1B1713',
  onInkSoft: '#4A433C',
  brand: '#F0782A',
  brandText: '#FF9A52',
  onBrandText: '#1B1713',
  brandSoft: '#33210F',
  green: '#4ADE80',
  greenSoft: '#12261A',
  amber: '#FBBF24',
  amberSoft: '#2B2210',
  red: '#F87171',
  redSoft: '#2E1515',
  blue: '#93B4FF',
  blueSoft: '#152036',
  hero: '#2A241F',
  onHero: '#F5EFE6',
  onHeroSoft: '#CFC5B9',
  heroTrack: 'rgba(245,239,230,0.14)',
  heroChip: 'rgba(245,239,230,0.10)',
  overlay: 'rgba(0,0,0,0.62)',
  shadow: '#000000',
  dock: 'rgba(35,30,25,0.88)',
  dockBorder: 'rgba(245,239,230,0.10)',
  banner: '#F5EFE6',
  onBanner: '#1B1713',
};

export type Tone = 'neutral' | 'brand' | 'brandFill' | 'green' | 'amber' | 'red' | 'blue' | 'inset';

/** Background and text colours of a tone (pills, icon discs). Always paired with a label. */
export function toneColors(th: Theme, tone: Tone): { bg: string; fg: string } {
  switch (tone) {
    case 'brand':
      return { bg: th.brandSoft, fg: th.brandText };
    case 'brandFill':
      return { bg: th.brandText, fg: th.onBrandText };
    case 'green':
      return { bg: th.greenSoft, fg: th.green };
    case 'amber':
      return { bg: th.amberSoft, fg: th.amber };
    case 'red':
      return { bg: th.redSoft, fg: th.red };
    case 'blue':
      return { bg: th.blueSoft, fg: th.blue };
    case 'inset':
      return { bg: th.inset, fg: th.muted };
    default:
      return { bg: th.plate, fg: th.textSoft };
  }
}

export const radius = { xs: 8, sm: 14, md: 18, lg: 24, xl: 32, pill: 999 };
export const space = { xxs: 2, xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32, xxxl: 48 };
/** The one horizontal edge every screen aligns to (spec: 20 pt). */
export const gutter = 20;
/** Minimum touch target (spec: 44 × 44 pt). */
export const touch = 44;
