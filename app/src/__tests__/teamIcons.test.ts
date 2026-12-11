import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildTeamIconPath, objectPathFromPublicUrl, TEAM_COVER_BUCKET } from '@/lib/branding';
import {
  findTeamIcon,
  isUploadedTeamIcon,
  TEAM_ICONS,
  teamIconPath,
  teamIconSrc,
} from '@/lib/teamIcons';

// Team icon (TEAM-ICON-001). organizations.icon holds a ready-made icon key or
// the URL of an upload; these helpers decide which and where to draw it from.

describe('team icon values', () => {
  it('has a picture in public/team-icons for every ready-made icon', () => {
    for (const icon of TEAM_ICONS) {
      const file = resolve(__dirname, '../../public', teamIconPath(icon.key).slice(1));
      expect(existsSync(file), icon.key).toBe(true);
    }
  });

  it('uses each key once', () => {
    const keys = TEAM_ICONS.map((i) => i.key);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('draws a ready-made icon from its file', () => {
    expect(teamIconSrc('marketing')).toBe('/team-icons/marketing.webp');
    expect(findTeamIcon('sales')?.label).toBe('Sales');
    expect(isUploadedTeamIcon('sales')).toBe(false);
  });

  it('draws an upload from its address', () => {
    const url = 'https://x.supabase.co/storage/v1/object/public/team-covers/o/icon-1.png';
    expect(isUploadedTeamIcon(url)).toBe(true);
    expect(findTeamIcon(url)).toBeNull();
    expect(teamIconSrc(url)).toBe(url);
  });

  it('draws nothing for no icon or an unknown value', () => {
    for (const v of [null, undefined, '', 'unknown', 'http://insecure']) {
      expect(teamIconSrc(v)).toBeNull();
    }
  });
});

describe('buildTeamIconPath', () => {
  it('keeps the upload in the team folder, beside the cover', () => {
    expect(buildTeamIconPath('org-1', 'image/png', 7)).toBe('org-1/icon-7.png');
    const key = buildTeamIconPath('org-9', 'image/webp', 42);
    const url = `https://x.supabase.co/storage/v1/object/public/${TEAM_COVER_BUCKET}/${key}`;
    expect(objectPathFromPublicUrl(url, TEAM_COVER_BUCKET)).toBe(key);
  });
});
