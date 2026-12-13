/**
 * supportMail.ts — Builds the support email and sends it through Resend (Cloudflare Pages Functions & Node).
 *
 * Every submission lands in one inbox. The subject starts `[app/type]` so a mail filter can label it,
 * and Reply-To is the user, so answering the email answers them.
 */

import {
  SUPPORT_CATEGORY_COPY,
  codePointLength,
  collapseSupportWhitespace,
  isValidEmail,
  sliceCodePoints,
  stripInvisibleAndControls,
  trimSupportWhitespace,
  type SupportCategory,
  type SupportSubmission,
} from './supportTypes';

interface CategoryPillStyle {
  accent: string;
  bg: string;
  border: string;
}

const PILL_STYLE_BY_CATEGORY: Record<SupportCategory, CategoryPillStyle> = {
  bug: { accent: '#cf222e', bg: '#ffebe9', border: '#ffcecb' },
  feature: { accent: '#8250df', bg: '#fbefff', border: '#e4ccff' },
  support: { accent: '#0969da', bg: '#ddf4ff', border: '#b6e3ff' },
};

const SUBJECT_LINE_LIMIT = 70;
const SUBJECT_MAX_LENGTH = 200;
const APP_NAME_MAX = 60;
const ASSISTANCE_LABEL_MAX = 48;
const SOURCE_LABEL_MAX = 80;
const TECHNICAL_LABEL_RE =
  /\b(?:diagnostics?|stack|trace|traceback|exception|logs?|payload|json|prompt|query|snippet)\b/i;

const RESEND_EMAILS_URL = 'https://api.resend.com/emails';
const SEND_TIMEOUT_MS = 10_000;
const DEFAULT_SENDER = 'onboarding@resend.dev';
const TAG_VALUE_RE = /[^A-Za-z0-9_-]+/g;
const TAG_VALUE_MAX = 256;

export interface SupportMailConfig {
  apiKey: string;
  inbox: string;
  sender: string;
}

function readEnvString(env: Record<string, unknown>, key: string): string | null {
  const value = env[key];
  if (typeof value !== 'string') {
    return null;
  }
  const trimmed = trimSupportWhitespace(value);
  return trimmed.length > 0 ? trimmed : null;
}

/** Reads Resend settings. `SUPPORT_FROM_EMAIL` defaults to Resend's test sender. */
export function readSupportMailConfig(env: Record<string, unknown>): SupportMailConfig | null {
  const apiKey = readEnvString(env, 'RESEND_API_KEY');
  const inbox = readEnvString(env, 'SUPPORT_INBOX_EMAIL');
  if (apiKey === null || inbox === null || !isValidEmail(inbox)) {
    return null;
  }
  return { apiKey, inbox, sender: readEnvString(env, 'SUPPORT_FROM_EMAIL') ?? DEFAULT_SENDER };
}

export interface SupportApp {
  id: string;
  name: string;
}

export interface SupportEmailInput {
  app: SupportApp;
  submission: SupportSubmission;
  accountRef?: string;
  extra?: ReadonlyArray<readonly [label: string, value: string]>;
  userAgent?: string;
  submittedAt: Date;
  assistanceType?: string;
  sourceLabel?: string;
  /** True for reports the app files on its own, so they sort apart from what people write. */
  automatic?: boolean;
}


const HTML_ESCAPE_MAP: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (ch) => HTML_ESCAPE_MAP[ch] ?? ch);
}

function extractFirstLine(message: string): string {
  const lines = message.split(/\r?\n/);
  for (const rawLine of lines) {
    const collapsed = collapseSupportWhitespace(rawLine);
    if (codePointLength(collapsed) > 0) {
      if (codePointLength(collapsed) > SUBJECT_LINE_LIMIT) {
        return `${sliceCodePoints(collapsed, SUBJECT_LINE_LIMIT)}\u2026`;
      }
      return collapsed;
    }
  }
  return '';
}

function cleanSingleLineLabel(value: string | undefined, maxLen: number): string | undefined {
  if (typeof value !== 'string') {
    return undefined;
  }
  const cleaned = collapseSupportWhitespace(stripInvisibleAndControls(value));
  if (codePointLength(cleaned) === 0) {
    return undefined;
  }
  return sliceCodePoints(cleaned, maxLen);
}

function truncateCodePoints(value: string, maxLen: number): string {
  if (codePointLength(value) <= maxLen) {
    return value;
  }
  return `${sliceCodePoints(value, maxLen - 1)}\u2026`;
}

interface ResolvedTicketLabels {
  appName: string;
  assistanceLabel: string;
  cleanSource: string | undefined;
  defaultTitle: string;
}

function resolveTicketLabels(input: SupportEmailInput): ResolvedTicketLabels {
  const { app, submission, assistanceType, sourceLabel } = input;
  const copy = SUPPORT_CATEGORY_COPY[submission.category];
  const defaultTitle = copy.title;
  const appName =
    cleanSingleLineLabel(app.name, APP_NAME_MAX) ??
    cleanSingleLineLabel(app.id, APP_NAME_MAX) ??
    'App';
  const cleanAssistance = cleanSingleLineLabel(assistanceType, ASSISTANCE_LABEL_MAX);
  const cleanSource = cleanSingleLineLabel(sourceLabel, SOURCE_LABEL_MAX);
  const assistanceLabel = cleanAssistance ?? cleanSource ?? defaultTitle;
  return { appName, assistanceLabel, cleanSource, defaultTitle };
}

function isTechnicalOrMultiline(label: string, value: string): boolean {
  return value.includes('\n') || value.includes('\r') || TECHNICAL_LABEL_RE.test(label);
}

function formatMetadataValue(label: string, value: string): string {
  if (isTechnicalOrMultiline(label, value)) {
    const normalized = value.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
    return `<pre style="margin:0;padding:8px 10px;background-color:#f6f8fa;border:1px solid #d0d7de;border-radius:6px;font-family:ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,'Liberation Mono',monospace;font-size:11.5px;line-height:1.45;color:#1f2328;white-space:pre-wrap;word-break:break-word;overflow-wrap:anywhere">${escapeHtml(normalized)}</pre>`;
  }
  return escapeHtml(value);
}

export function buildDescriptionHtml(input: SupportEmailInput): string {
  const { submission, accountRef, extra, userAgent, submittedAt } = input;
  const { appName, assistanceLabel, cleanSource, defaultTitle } = resolveTicketLabels(input);
  const pillStyle = PILL_STYLE_BY_CATEGORY[submission.category];
  const sentIso = submittedAt.toISOString();

  let subline: string;
  if (cleanSource !== undefined && cleanSource !== assistanceLabel) {
    subline = `${cleanSource} \u00b7 ${sentIso}`;
  } else if (assistanceLabel !== defaultTitle) {
    subline = `${defaultTitle} \u00b7 ${sentIso}`;
  } else {
    subline = `Sent ${sentIso}`;
  }

  const escapedMessage = escapeHtml(submission.message).replace(/\r?\n/g, '<br>');

  const replyTo =
    submission.email !== undefined && submission.email.length > 0
      ? submission.email
      : 'No email given';
  const accountValue =
    accountRef !== undefined && accountRef.length > 0
      ? `Signed in \u00b7 ${accountRef}`
      : 'Signed out';

  const metaCandidates: Array<readonly [string, string | undefined]> = [
    ['App', appName],
    ['Assistance type', assistanceLabel],
    ['Reply to', replyTo],
    ['Account', accountValue],
  ];

  if (extra !== undefined) {
    for (const [label, value] of extra) {
      metaCandidates.push([label, value]);
    }
  }

  metaCandidates.push(
    ['Page', submission.context?.route],
    ['App version', submission.context?.appVersion],
    ['Device', userAgent],
    ['Language', submission.context?.locale],
    ['Time zone', submission.context?.timeZone],
    ['Viewport', submission.context?.viewport],
    ['Sent', sentIso],
  );

  const rowLines: string[] = [];
  for (const [label, value] of metaCandidates) {
    if (label.length > 0 && value !== undefined && value.length > 0) {
      const renderedValue = formatMetadataValue(label, value);
      rowLines.push(
        `    <tr><td style="padding:7px 12px;border:1px solid #d0d7de;background-color:#f6f8fa;font-weight:600;color:#57606a;white-space:nowrap;vertical-align:top;width:130px">${escapeHtml(label)}</td><td style="padding:7px 12px;border:1px solid #d0d7de;vertical-align:top;word-break:break-word">${renderedValue}</td></tr>`,
      );
    }
  }

  return [
    `<div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;font-size:14px;line-height:1.55;color:#1f2328">`,
    `  <div style="background-color:#f6f8fa;border:1px solid #d0d7de;border-left:4px solid ${escapeHtml(pillStyle.accent)};border-radius:8px;padding:12px 14px;margin:0 0 16px">`,
    `    <div style="margin:0 0 6px">`,
    `      <span style="display:inline-block;padding:2px 8px;border-radius:999px;background-color:#1f2328;color:#ffffff;font-size:11px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;margin:0 6px 2px 0">${escapeHtml(appName)}</span>`,
    `      <span style="display:inline-block;padding:2px 9px;border-radius:999px;background-color:${escapeHtml(pillStyle.bg)};border:1px solid ${escapeHtml(pillStyle.border)};color:${escapeHtml(pillStyle.accent)};font-size:11px;font-weight:700;letter-spacing:.02em;margin:0 0 2px 0">${escapeHtml(assistanceLabel)}</span>`,
    `    </div>`,
    `    <p style="margin:0;font-size:12px;color:#57606a">${escapeHtml(subline)}</p>`,
    `  </div>`,
    `  <div style="padding:4px 2px 16px;margin:0 0 16px;border-bottom:1px solid #d0d7de">`,
    `    <p style="margin:0;font-size:14px;line-height:1.6;color:#1f2328;word-break:break-word">${escapedMessage}</p>`,
    `  </div>`,
    `  <table style="width:100%;border-collapse:collapse;border:1px solid #d0d7de;font-size:12px;color:#24292f">`,
    ...rowLines,
    `  </table>`,
    `</div>`,
  ].join('\n');
}


export interface SupportEmail {
  subject: string;
  html: string;
  text: string;
  replyTo?: string;
  tags: Array<{ name: string; value: string }>;
}

function mailTagValue(value: string): string {
  const cleaned = value.replace(TAG_VALUE_RE, '-').replace(/^-+|-+$/g, '').slice(0, TAG_VALUE_MAX);
  return cleaned.length > 0 ? cleaned : 'none';
}

export function buildSupportEmail(input: SupportEmailInput): SupportEmail {
  const { submission } = input;
  const { appName } = resolveTicketLabels(input);
  const appId = mailTagValue((input.app.id || appName).toLowerCase());
  const typeKey = input.automatic ?  `${submission.category}-auto` : submission.category;
  const firstLine = extractFirstLine(submission.message);
  const prefix = `[${appId}/${typeKey}]`;
  const subject = truncateCodePoints(firstLine.length > 0 ? `${prefix} ${firstLine}` : prefix, SUBJECT_MAX_LENGTH);
  const hasReplyTo = submission.email !== undefined && submission.email.length > 0;

  return {
    subject,
    html: buildDescriptionHtml(input),
    text: submission.message,
    ...(hasReplyTo ? { replyTo: submission.email } : {}),
    tags: [
      { name: 'app', value: appId },
      { name: 'type', value: mailTagValue(typeKey) },
    ],
  };
}

export class SupportMailError extends Error {
  status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'SupportMailError';
    this.status = status;
  }
}

/** Sends the email through Resend and returns its id. */
export async function sendSupportEmail(
  config: SupportMailConfig,
  email: SupportEmail,
  fetchImpl: typeof fetch = fetch,
): Promise<string> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), SEND_TIMEOUT_MS);
  try {
    const res = await fetchImpl(RESEND_EMAILS_URL, {
      method: 'POST',
      headers: { Authorization: `Bearer ${config.apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from: config.sender,
        to: [config.inbox],
        subject: email.subject,
        html: email.html,
        text: email.text,
        tags: email.tags,
        ...(email.replyTo !== undefined ? { reply_to: email.replyTo } : {}),
      }),
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new SupportMailError(`Support email rejected (${res.status})`, res.status);
    }
    let data: unknown;
    try {
      data = await res.json();
    } catch {
      throw new SupportMailError('Support email response was not valid JSON', res.status);
    }
    const id = typeof data === 'object' && data !== null ? (data as Record<string, unknown>).id : undefined;
    if (typeof id !== 'string' || id.length === 0) {
      throw new SupportMailError('Support email response did not include an id', res.status);
    }
    return id;
  } catch (err) {
    if (err instanceof SupportMailError) {
      throw err;
    }
    throw new SupportMailError('Support email network failure', 0);
  } finally {
    clearTimeout(timer);
  }
}
