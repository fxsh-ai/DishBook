import { afterEach, describe, expect, it, vi } from 'vitest';
import goldenFixture from '../../fixtures/supportTicketGolden.json';
import {
  SupportMailError,
  buildSupportEmail,
  readSupportMailConfig,
  sendSupportEmail,
  type SupportApp,
  type SupportEmail,
  type SupportMailConfig,
} from '../../../lib/support/supportMail';
import type { SupportSubmission } from '../../../lib/support/supportTypes';

const BASE_ENV: Record<string, string> = {
  RESEND_API_KEY: 're_secret_key',
  SUPPORT_INBOX_EMAIL: 'inbox@example.com',
  SUPPORT_FROM_EMAIL: 'Support <support@example.com>',
};

const CONFIG: SupportMailConfig = {
  apiKey: 're_secret_key',
  inbox: 'inbox@example.com',
  sender: 'Support <support@example.com>',
};

const SAMPLE: SupportEmail = { subject: '[example/bug] Hi', html: '<p>Hi</p>', text: 'Hi', tags: [] };

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

describe('supportMail', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('matches golden email parity cases exactly', () => {
    expect(goldenFixture.cases.length).toBeGreaterThan(0);
    for (const testCase of goldenFixture.cases) {
      const input = testCase.input;
      const email = buildSupportEmail({
        app: input.app as SupportApp,
        submission: input.submission as SupportSubmission,
        accountRef: input.accountRef,
        extra: input.extra?.map((pair) => [pair[0] ?? '', pair[1] ?? ''] as const),
        userAgent: input.userAgent,
        submittedAt: new Date(input.submittedAt),
        assistanceType: input.assistanceType,
        sourceLabel: input.sourceLabel,
        automatic: (input as { automatic?: boolean }).automatic,
      });
      expect(email).toEqual(testCase.expected.email);
    }
  });

  it('readSupportMailConfig needs a key and a valid inbox, and defaults the sender', () => {
    expect(readSupportMailConfig(BASE_ENV)).toEqual(CONFIG);
    for (const key of ['RESEND_API_KEY', 'SUPPORT_INBOX_EMAIL']) {
      const missing = { ...BASE_ENV };
      delete missing[key];
      expect(readSupportMailConfig(missing)).toBeNull();
      expect(readSupportMailConfig({ ...BASE_ENV, [key]: '   ' })).toBeNull();
    }
    expect(readSupportMailConfig({ ...BASE_ENV, SUPPORT_INBOX_EMAIL: 'nope' })).toBeNull();
    expect(readSupportMailConfig({ ...BASE_ENV, SUPPORT_INBOX_EMAIL: `${'a'.repeat(245)}@example.com` })).toBeNull();
    const { SUPPORT_FROM_EMAIL: _unused, ...withoutSender } = BASE_ENV;
    expect(readSupportMailConfig(withoutSender)?.sender).toBe('onboarding@resend.dev');
  });

  it('posts to Resend with the key, inbox, reply-to and tags, and returns the id', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ id: 'mail_123' }));
    const email = buildSupportEmail({
      app: { id: 'example', name: 'Example' },
      submission: { category: 'support', message: 'Need help', email: 'ada@example.com' },
      submittedAt: new Date('2026-11-12T22:00:00Z'),
    });

    await expect(sendSupportEmail(CONFIG, email, fetchMock)).resolves.toBe('mail_123');

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://api.resend.com/emails');
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer re_secret_key');
    const body = JSON.parse(init.body as string) as Record<string, unknown>;
    expect(body).toMatchObject({
      from: CONFIG.sender,
      to: ['inbox@example.com'],
      reply_to: 'ada@example.com',
      subject: '[example/support] Need help',
      tags: [{ name: 'app', value: 'example' }, { name: 'type', value: 'support' }],
    });
  });

  it('throws SupportMailError on rejection, invalid JSON, missing id, and network failure without leaking the key', async () => {
    const cases: Array<[Promise<string>, number]> = [
      [sendSupportEmail(CONFIG, SAMPLE, vi.fn().mockResolvedValue(jsonResponse({}, 422))), 422],
      [sendSupportEmail(CONFIG, SAMPLE, vi.fn().mockResolvedValue(new Response('not json', { status: 200 }))), 200],
      [sendSupportEmail(CONFIG, SAMPLE, vi.fn().mockResolvedValue(jsonResponse({ nope: 1 }))), 200],
      [sendSupportEmail(CONFIG, SAMPLE, vi.fn().mockRejectedValue(new Error('down re_secret_key'))), 0],
    ];
    for (const [promise, status] of cases) {
      const err = await promise.catch((e: unknown) => e);
      expect(err).toBeInstanceOf(SupportMailError);
      expect((err as SupportMailError).status).toBe(status);
      expect((err as SupportMailError).message).not.toContain('re_secret_key');
    }
  });

  it('aborts a request that hangs past the timeout', async () => {
    vi.useFakeTimers();
    const hanging = vi.fn((_url: string, init: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init.signal?.addEventListener('abort', () => reject(new Error('aborted')));
      }),
    );
    const pending = sendSupportEmail(CONFIG, SAMPLE, hanging as unknown as typeof fetch).catch((e: unknown) => e);
    await vi.advanceTimersByTimeAsync(10_000);
    const err = await pending;
    expect(err).toBeInstanceOf(SupportMailError);
    expect((err as SupportMailError).status).toBe(0);
  });

  it('falls back on blank labels, caps the subject, and escapes untrusted html', () => {
    const submittedAt = new Date('2026-11-12T22:00:00Z');
    const fallback = buildSupportEmail({
      app: { id: 'example', name: 'Example' },
      submission: { category: 'support', message: 'Account help', email: 'ada@example.com' },
      submittedAt,
      assistanceType: ' ​\t ',
      sourceLabel: '  \n ',
    });
    expect(fallback.subject).toBe('[example/support] Account help');
    expect(fallback.html).toContain('>Support request<');

    const long = buildSupportEmail({
      app: { id: 'example', name: 'App' },
      submission: { category: 'bug', message: '\u{1F680}'.repeat(300) },
      submittedAt,
    });
    expect(Array.from(long.subject).length).toBeLessThanOrEqual(200);

    const unsafe = buildSupportEmail({
      app: { id: 'example', name: 'App<img>' },
      submission: { category: 'bug', message: '<svg onload=alert(1)>' },
      submittedAt,
      extra: [['Notes<script>', 'Line 1\r\nLine 2 <b>bold</b>']],
    });
    for (const raw of ['<script>', '<svg', '<img', '<b>']) {
      expect(unsafe.html).not.toContain(raw);
    }
    expect(unsafe.html).toContain('Line 2 &lt;b&gt;bold&lt;/b&gt;');
  });
});
