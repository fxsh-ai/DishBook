import { describe, expect, it } from 'vitest';
import goldenFixture from '../../fixtures/supportTicketGolden.json';
import {
  SUPPORT_CATEGORIES,
  SUPPORT_CATEGORY_COPY,
  SUPPORT_EMAIL_MAX,
  SUPPORT_MESSAGE_MAX,
  emailRequired,
  isValidEmail,
  validateSupportSubmission,
} from '../../../lib/support/supportTypes';

describe('supportTypes', () => {
  it('defines categories in fixed order with complete copy', () => {
    expect(SUPPORT_CATEGORIES).toEqual(['bug', 'feature', 'support']);
    expect(SUPPORT_CATEGORY_COPY.bug.icon).toBe('bug');
    expect(SUPPORT_CATEGORY_COPY.feature.icon).toBe('lightbulb');
    expect(SUPPORT_CATEGORY_COPY.support.icon).toBe('headset');
    expect(emailRequired('bug')).toBe(false);
    expect(emailRequired('feature')).toBe(false);
    expect(emailRequired('support')).toBe(true);
  });

  it('validates email format and max length', () => {
    expect(isValidEmail('ada@example.com')).toBe(true);
    expect(isValidEmail('  ada@example.com  ')).toBe(true);
    expect(isValidEmail('')).toBe(false);
    expect(isValidEmail('not-an-email')).toBe(false);
    expect(isValidEmail('a@b')).toBe(false);

    const maxLocal = 'a'.repeat(SUPPORT_EMAIL_MAX - '@example.com'.length);
    expect(isValidEmail(`${maxLocal}@example.com`)).toBe(true);
    expect(isValidEmail(`${maxLocal}x@example.com`)).toBe(false);

    const emojiLocal = '🚀'.repeat(SUPPORT_EMAIL_MAX - '@example.com'.length);
    expect(isValidEmail(`${emojiLocal}@example.com`)).toBe(true);
    expect(isValidEmail(`${emojiLocal}x@example.com`)).toBe(false);
    expect(isValidEmail('\u0085ada@example.com\u0085')).toBe(true);
  });

  it('rejects missing or invalid category with exact error', () => {
    expect(validateSupportSubmission(null)).toEqual({
      ok: false,
      error: 'Choose a message type',
    });
    expect(validateSupportSubmission({ category: 'other', message: 'hello' })).toEqual({
      ok: false,
      error: 'Choose a message type',
    });
  });

  it('rejects too-short and too-long messages with exact errors', () => {
    expect(validateSupportSubmission({ category: 'bug', message: 'hi' })).toEqual({
      ok: false,
      error: 'Write a little more so we can help',
    });
    expect(validateSupportSubmission({ category: 'bug', message: '   ab   ' })).toEqual({
      ok: false,
      error: 'Write a little more so we can help',
    });
    expect(
      validateSupportSubmission({
        category: 'bug',
        message: 'x'.repeat(SUPPORT_MESSAGE_MAX + 1),
      }),
    ).toEqual({
      ok: false,
      error: 'Keep it under 4000 characters',
    });
  });

  it('requires email only for support and validates format when provided', () => {
    expect(
      validateSupportSubmission({
        category: 'support',
        message: 'Need help signing in',
      }),
    ).toEqual({
      ok: false,
      error: 'Add your email so we can reply',
    });

    expect(
      validateSupportSubmission({
        category: 'support',
        message: 'Need help signing in',
        email: '   ',
      }),
    ).toEqual({
      ok: false,
      error: 'Add your email so we can reply',
    });

    expect(
      validateSupportSubmission({
        category: 'bug',
        message: 'Button stops responding',
        email: '   ',
      }),
    ).toEqual({
      ok: true,
      value: {
        category: 'bug',
        message: 'Button stops responding',
      },
    });

    expect(
      validateSupportSubmission({
        category: 'feature',
        message: 'Add keyboard shortcut',
        email: 'bad-email',
      }),
    ).toEqual({
      ok: false,
      error: "That email doesn't look right",
    });
  });

  it('trims message and email, truncates context fields to 200 chars, and ignores unknown keys', () => {
    const longValue = 'z'.repeat(250);
    const result = validateSupportSubmission({
      category: 'support',
      message: '  Cannot open settings page  ',
      email: '  user@example.com  ',
      extraInjected: 'ignored',
      context: {
        route: longValue,
        appVersion: '2.1.0',
        locale: 'en-US',
        timeZone: 'America/New_York',
        viewport: '390x844',
        unknownNested: 'ignored',
      },
    });

      expect(result).toEqual({
      ok: true,
      value: {
        category: 'support',
        message: 'Cannot open settings page',
        email: 'user@example.com',
        context: {
          route: 'z'.repeat(200),
          appVersion: '2.1.0',
          locale: 'en-US',
          timeZone: 'America/New_York',
          viewport: '390x844',
        },
      },
    });
  });

  it('matches golden validation cases identically with Python', () => {
    expect(goldenFixture.validationCases.length).toBeGreaterThan(0);
    for (const testCase of goldenFixture.validationCases) {
      expect(validateSupportSubmission(testCase.input)).toEqual(testCase.expected);
    }
  });
});
