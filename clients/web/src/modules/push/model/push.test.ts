// Run: pnpm exec vitest run --config vitest.unit.config.ts clients/web/src/modules/push
import { describe, expect, it } from 'vitest';
import { parseWanted, registrationRequest, settingsView, startPlan } from '@web/modules/push/model/push';

const facts = { native: true, wanted: true, permission: 'granted', asked: false } as const;

describe('startPlan (D-189)', () => {
  it('registers when the person wants it and Android allows it', () => {
    expect(startPlan(facts)).toBe('register');
  });

  it('asks once when the person was never asked', () => {
    expect(startPlan({ ...facts, permission: 'prompt' })).toBe('ask-then-register');
  });

  it('never asks twice by itself: after a dismissed prompt only the Settings switch asks again', () => {
    expect(startPlan({ ...facts, permission: 'prompt', asked: true })).toBe('skip');
  });

  it('does nothing once Android refused, and does not nag', () => {
    expect(startPlan({ ...facts, permission: 'denied' })).toBe('skip');
  });

  it('does nothing when the person switched it off, even with permission', () => {
    expect(startPlan({ ...facts, wanted: false })).toBe('skip');
  });

  it('does nothing outside the installed app', () => {
    expect(startPlan({ ...facts, native: false })).toBe('skip');
  });
});

describe('settingsView (D-189)', () => {
  const base = { native: true, ready: true, wanted: true, permission: 'granted' } as const;

  it('is on when wanted and allowed', () => {
    expect(settingsView(base)).toBe('on');
  });

  it('is off when switched off, or wanted but not yet allowed', () => {
    expect(settingsView({ ...base, wanted: false })).toBe('off');
    expect(settingsView({ ...base, permission: 'prompt' })).toBe('off');
  });

  it('is blocked when Android refused, whatever the switch says — it carries the help line', () => {
    expect(settingsView({ ...base, permission: 'denied' })).toBe('blocked');
    expect(settingsView({ ...base, permission: 'denied', wanted: false })).toBe('blocked');
  });

  it('is loading until permission is read, and unavailable off the installed app', () => {
    expect(settingsView({ ...base, ready: false })).toBe('loading');
    expect(settingsView({ ...base, native: false })).toBe('unavailable');
  });
});

describe('parseWanted', () => {
  it('is on unless the stored value says false', () => {
    expect(parseWanted(null)).toBe(true);
    expect(parseWanted('true')).toBe(true);
    expect(parseWanted('garbage')).toBe(true);
    expect(parseWanted('false')).toBe(false);
  });
});

describe('registrationRequest', () => {
  it('names the platform and carries the version when there is one', () => {
    expect(registrationRequest('tok', '1.4')).toEqual({
      token: 'tok',
      platform: 'android',
      appVersion: '1.4',
    });
    expect(registrationRequest('tok', undefined)).toEqual({ token: 'tok', platform: 'android' });
    expect(registrationRequest('tok', '')).toEqual({ token: 'tok', platform: 'android' });
  });
});
