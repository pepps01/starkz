/**
 * Starz design tokens — Direction B "Clean Ledger" (mirrors frontend/src/app/globals.css).
 * Components read the active palette with useTheme() / makeStyles() from '@/lib/theme'.
 * Red (Pantone 186 C) is reserved for brand and primary actions; YES = blue, NO = graphite.
 */
export const light = {
  canvas: '#F4F4F2',
  surface: '#FFFFFF',
  sunken: '#E9E9E6',
  line: '#E3E3E0',
  lineSoft: '#EDEDEA',
  lineStrong: '#D4D4D0',
  ink: '#1D1E20',
  inkSoft: '#3A3D41',
  muted: '#53565A',
  /** Text on an ink-coloured background. */
  onInk: '#FFFFFF',

  brand: '#C8102E',
  brandDeep: '#8A0B20',
  brandTint: '#FBE9EC',

  yes: '#1F5FD1',
  yesInk: '#1A50B3',
  yesTint: '#EEF3FC',
  no: '#3A3D41',
  noTint: '#EFEFEC',
  chartNo: '#8C8F93',

  ok: '#0E6B3D',
  okTint: '#E6F4EC',

  // dark portfolio card (stays dark in both themes)
  night: '#1D1E20',
  nightRaised: '#2C2E31',
  nightMuted: '#C9CBCE',
  nightPositive: '#9CC0FF',
  nightBrand: '#FFB3BF',
};

export type Palette = typeof light;

/** Dark theme; mirrors :root[data-theme="dark"] in frontend/src/app/globals.css. */
export const dark: Palette = {
  canvas: '#121315',
  surface: '#1B1C1F',
  sunken: '#26282B',
  line: '#2C2E32',
  lineSoft: '#24262A',
  lineStrong: '#3A3D42',
  ink: '#ECECEA',
  inkSoft: '#C9CACC',
  muted: '#9A9DA2',
  onInk: '#121315',

  brand: '#D81F3C',
  brandDeep: '#FF8A9B',
  brandTint: '#3A1219',

  yes: '#2F6FE0',
  yesInk: '#8DB4FF',
  yesTint: '#16233D',
  no: '#6B6F75',
  noTint: '#2A2C30',
  chartNo: '#7D8187',

  ok: '#5FD39A',
  okTint: '#12301F',

  night: '#26282B',
  nightRaised: '#33363A',
  nightMuted: '#C9CBCE',
  nightPositive: '#9CC0FF',
  nightBrand: '#FFB3BF',
};

/** Lato has no 500/600 weights: medium maps to regular and semibold to bold, as on the web. */
export const F = {
  light: 'Lato_300Light',
  regular: 'Lato_400Regular',
  medium: 'Lato_400Regular',
  semibold: 'Lato_700Bold',
  bold: 'Lato_700Bold',
  display: 'Lato_700Bold',
  displayBold: 'Lato_900Black',
} as const;

/** Tabular figures for prices and quantities. */
export const tabular = { fontVariant: ['tabular-nums' as const] };

export const R = { sm: 8, md: 12, lg: 16, xl: 18, pill: 999 } as const;
export const S = { xs: 4, sm: 8, md: 12, lg: 16, xl: 20, xxl: 24 } as const;
