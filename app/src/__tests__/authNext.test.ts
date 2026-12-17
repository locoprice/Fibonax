import { describe, expect, it } from 'vitest';
import { safeNextPath, withNext } from '@/lib/authNext';

// Sign-up and sign-in land on `?next=` after the account is ready (the
// pricing page's Get Pro button points at Settings > Plan & billing).

describe('safeNextPath', () => {
  it('keeps an address inside the app', () => {
    expect(safeNextPath('/settings?tab=billing')).toBe('/settings?tab=billing');
  });

  it('goes home when there is none', () => {
    expect(safeNextPath(null)).toBe('/');
    expect(safeNextPath('')).toBe('/');
  });

  it('never leaves the app', () => {
    expect(safeNextPath('https://example.com')).toBe('/');
    expect(safeNextPath('//example.com')).toBe('/');
    expect(safeNextPath('/\\example.com')).toBe('/');
    expect(safeNextPath('javascript:alert(1)')).toBe('/');
  });
});

describe('withNext', () => {
  it('attaches the page, encoded', () => {
    expect(withNext('/signup', '/settings?tab=billing')).toBe('/signup?next=%2Fsettings%3Ftab%3Dbilling');
  });

  it('leaves the address alone when going home', () => {
    expect(withNext('/login', '/')).toBe('/login');
  });
});
