// Team icons (TEAM-ICON-001). `organizations.icon` holds either the key of one
// of these ready-made icons (the artwork is `public/team-icons/<key>.webp`) or
// the https URL of an image a team admin uploaded. Pure module so the picker
// list and the key/URL split stay unit-testable.

export const TEAM_ICONS = [
  { key: 'marketing', label: 'Marketing' },
  { key: 'sales', label: 'Sales' },
  { key: 'legal', label: 'Legal' },
  { key: 'product', label: 'Product' },
  { key: 'engineering', label: 'Engineering' },
  { key: 'design', label: 'Design' },
  { key: 'operations', label: 'Operations' },
  { key: 'support', label: 'Support' },
  { key: 'finance', label: 'Finance' },
  { key: 'people', label: 'Human resources' },
  { key: 'it-security', label: 'IT and security' },
  { key: 'executive', label: 'Executive' },
  { key: 'data', label: 'Data and analytics' },
  { key: 'customer-success', label: 'Customer success' },
  { key: 'growth', label: 'Growth and strategy' },
  { key: 'research', label: 'Research and development' },
  { key: 'partnerships', label: 'Partnerships' },
  { key: 'creative', label: 'Creative and content' },
  { key: 'ai', label: 'AI and automations' },
  { key: 'ai-simple', label: 'AI' },
  { key: 'community', label: 'Community and events' },
  { key: 'communications', label: 'PR and communications' },
] as const;

export type TeamIconKey = (typeof TEAM_ICONS)[number]['key'];

/** A team icon is an uploaded image when it is an https URL. */
export function isUploadedTeamIcon(icon: string | null | undefined): icon is string {
  return typeof icon === 'string' && icon.startsWith('https://');
}

/** The ready-made icon a value names, or null for an upload, nothing or an unknown key. */
export function findTeamIcon(icon: string | null | undefined): (typeof TEAM_ICONS)[number] | null {
  return TEAM_ICONS.find((i) => i.key === icon) ?? null;
}

/** Where a ready-made icon's picture is served from. */
export function teamIconPath(key: TeamIconKey): string {
  return `/team-icons/${key}.webp`;
}

/** The picture to draw for a team icon value, or null when there is none to draw. */
export function teamIconSrc(icon: string | null | undefined): string | null {
  if (isUploadedTeamIcon(icon)) return icon;
  const preset = findTeamIcon(icon);
  return preset ? teamIconPath(preset.key) : null;
}
