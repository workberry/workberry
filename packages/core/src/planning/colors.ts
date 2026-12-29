/**
 * One colour per person, the same on every screen. The first four were checked against each other
 * in every combination, for normal and colour-blind vision, on white and on the dark panel
 * (`#0f172a`); later slots are only safe beside their neighbours, so names always go with them.
 */
export interface PersonColor {
  id: string;
  label: string;
  /** On white. */
  light: string;
  /** On the dark panel. */
  dark: string;
  /** Text on top of the light fill. */
  ink: '#ffffff' | '#0b0b0b';
}

export const PERSON_COLORS: readonly PersonColor[] = [
  { id: 'blue', label: 'Blue', light: '#257de0', dark: '#338ced', ink: '#ffffff' },
  { id: 'orange', label: 'Orange', light: '#f47230', dark: '#e76624', ink: '#0b0b0b' },
  { id: 'teal', label: 'Teal', light: '#00b894', dark: '#00a888', ink: '#0b0b0b' },
  { id: 'plum', label: 'Plum', light: '#8d1a89', dark: '#a3489d', ink: '#ffffff' },
  { id: 'yellow', label: 'Yellow', light: '#f2a600', dark: '#d28e05', ink: '#0b0b0b' },
  { id: 'green', label: 'Green', light: '#008a17', dark: '#0aac23', ink: '#ffffff' },
  { id: 'violet', label: 'Violet', light: '#6a4ce2', dark: '#9887ef', ink: '#ffffff' },
  { id: 'red', label: 'Red', light: '#ec4647', dark: '#eb6263', ink: '#0b0b0b' },
  { id: 'sky', label: 'Sky', light: '#0e9fbf', dark: '#2cb8d8', ink: '#0b0b0b' },
  { id: 'pink', label: 'Pink', light: '#d6407e', dark: '#e06c9f', ink: '#ffffff' },
  { id: 'brown', label: 'Brown', light: '#8d5c24', dark: '#a97b45', ink: '#ffffff' },
  { id: 'graphite', label: 'Graphite', light: '#5a6b7e', dark: '#7e92a6', ink: '#ffffff' },
];

/** As many people as there are colours; the planning screens stay readable up to here. */
export const CORE_TEAM_LIMIT = PERSON_COLORS.length;

/** For anyone without a colour of their own. */
export const NEUTRAL_COLOR: PersonColor = { id: 'none', label: 'Grey', light: '#94a3b8', dark: '#94a3b8', ink: '#0b0b0b' };

export function isPersonColor(id: string): boolean {
  return PERSON_COLORS.some((color) => color.id === id);
}

export function personColor(id: string | null | undefined): PersonColor {
  return PERSON_COLORS.find((color) => color.id === id) ?? NEUTRAL_COLOR;
}

/** The first colour nobody on the team has yet, or null when all are taken. */
export function nextFreeColor(taken: Iterable<string | null>): string | null {
  const used = new Set(taken);
  return PERSON_COLORS.find((color) => !used.has(color.id))?.id ?? null;
}
