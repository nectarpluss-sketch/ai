// AI M580 design tokens — ported from the original web design system (styles.css).
// Dark obsidian interface, warm amber primary, cyan accent. Never hardcode colors
// in components; import from here so the identity stays consistent.

export const COLORS = {
  background: "#14151C",
  foreground: "#F4F5F7",
  card: "#1D1F27",
  surface: "#1D1F27",
  surfaceStrong: "#262935",
  secondary: "#23262F",
  secondaryHover: "#2A2D38",
  muted: "#282A33",
  mutedForeground: "#A6AAB6",
  primary: "#F2B23C",
  primaryForeground: "#2A2012",
  accent: "#34CBCE",
  accentForeground: "#0E2224",
  destructive: "#E14B3B",
  destructiveBg: "rgba(225,75,59,0.12)",
  border: "rgba(255,255,255,0.10)",
  borderStrong: "rgba(255,255,255,0.16)",
  input: "rgba(255,255,255,0.06)",
  // brand gradient (amber -> cyan)
  brandStart: "#F2B23C",
  brandEnd: "#34CBCE",
} as const;

export const BRAND_GRADIENT = [COLORS.brandStart, COLORS.brandEnd] as const;

export const FONTS = {
  body: "Tajawal",
  medium: "Tajawal-Medium",
  bold: "Tajawal-Bold",
  extra: "Tajawal-ExtraBold",
  display: "SpaceGrotesk",
} as const;

export const RADIUS = {
  sm: 8,
  md: 12,
  lg: 16,
  xl: 20,
  xxl: 24,
  xxxl: 28,
  pill: 999,
} as const;

export const SPACING = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 24,
  xxl: 32,
} as const;

// amber glow shadow (shadow-glow equivalent)
export const glowShadow = {
  shadowColor: COLORS.primary,
  shadowOffset: { width: 0, height: 10 },
  shadowOpacity: 0.35,
  shadowRadius: 20,
  elevation: 8,
} as const;

// dark panel shadow (shadow-panel equivalent)
export const panelShadow = {
  shadowColor: "#000000",
  shadowOffset: { width: 0, height: 16 },
  shadowOpacity: 0.5,
  shadowRadius: 30,
  elevation: 6,
} as const;
