/**
 * supportTypes.ts — Shared category copy, limits, and validation for support & feedback submissions.
 */

export const SUPPORT_CATEGORIES = ['bug', 'feature', 'support'] as const;
export type SupportCategory = (typeof SUPPORT_CATEGORIES)[number];

export const SUPPORT_MESSAGE_MIN = 3;
export const SUPPORT_MESSAGE_MAX = 4000;
export const SUPPORT_EMAIL_MAX = 254;
const CONTEXT_FIELD_MAX = 200;

const EMAIL_SHAPE_PATTERN = /^[^@]+@[^@]+\.[^@]+$/;

export function codePointLength(value: string): number {
  return Array.from(value).length;
}

export function sliceCodePoints(value: string, max: number): string {
  return Array.from(value).slice(0, max).join('');
}

function isStrippedCodePoint(cp: number): boolean {
  return (
    (cp >= 0x0000 && cp <= 0x0008) ||
    (cp >= 0x000b && cp <= 0x001f) ||
    (cp >= 0x200b && cp <= 0x200f) ||
    (cp >= 0x202a && cp <= 0x202e) ||
    (cp >= 0x2066 && cp <= 0x2069) ||
    cp === 0xfeff
  );
}

/** Strips invisible/bidi format chars, BOM, and C0 controls except \\n and \\t. */
export function stripInvisibleAndControls(value: string): string {
  let out = '';
  for (const ch of value) {
    const cp = ch.codePointAt(0);
    if (cp !== undefined && !isStrippedCodePoint(cp)) {
      out += ch;
    }
  }
  return out;
}

function isSupportWhitespace(cp: number): boolean {
  return (
    (cp >= 0x0009 && cp <= 0x000d) ||
    cp === 0x0020 ||
    cp === 0x0085 ||
    cp === 0x00a0 ||
    cp === 0x1680 ||
    (cp >= 0x2000 && cp <= 0x200a) ||
    cp === 0x2028 ||
    cp === 0x2029 ||
    cp === 0x202f ||
    cp === 0x205f ||
    cp === 0x3000
  );
}

export function trimSupportWhitespace(value: string): string {
  const chars = Array.from(value);
  let start = 0;
  let end = chars.length;
  while (start < end) {
    const cp = chars[start]?.codePointAt(0);
    if (cp === undefined || !isSupportWhitespace(cp)) {
      break;
    }
    start += 1;
  }
  while (end > start) {
    const cp = chars[end - 1]?.codePointAt(0);
    if (cp === undefined || !isSupportWhitespace(cp)) {
      break;
    }
    end -= 1;
  }
  return chars.slice(start, end).join('');
}

export function collapseSupportWhitespace(value: string): string {
  let out = '';
  let inSpace = false;
  for (const ch of value) {
    const cp = ch.codePointAt(0);
    if (cp !== undefined && isSupportWhitespace(cp)) {
      if (out.length > 0 && !inSpace) {
        out += ' ';
        inSpace = true;
      }
      continue;
    }
    out += ch;
    inSpace = false;
  }
  return inSpace ? out.slice(0, -1) : out;
}

function hasSupportWhitespace(value: string): boolean {
  for (const ch of value) {
    const cp = ch.codePointAt(0);
    if (cp !== undefined && isSupportWhitespace(cp)) {
      return true;
    }
  }
  return false;
}

export interface SupportContext {
  route?: string;
  appVersion?: string;
  locale?: string;
  timeZone?: string;
  viewport?: string;
}

export interface SupportSubmission {
  category: SupportCategory;
  message: string;
  email?: string;
  context?: SupportContext;
}

export interface SupportCategoryMeta {
  toggleLabel: string;
  icon: string;
  helper: string;
  messageLabel: string;
  placeholder: string;
  submitLabel: string;
  title: string;
  emailRequired: boolean;
}

export const SUPPORT_CATEGORY_COPY: Record<SupportCategory, SupportCategoryMeta> = {
  bug: {
    toggleLabel: 'Bug',
    icon: 'bug',
    helper: 'Tell us what happened and what you expected.',
    messageLabel: 'What went wrong',
    placeholder: 'e.g. The save button does nothing after I edit a step',
    submitLabel: 'Send report',
    title: 'Bug report',
    emailRequired: false,
  },
  feature: {
    toggleLabel: 'Idea',
    icon: 'lightbulb',
    helper: 'What would make the app better for you?',
    messageLabel: 'Your idea',
    placeholder: 'e.g. Let me reorder steps by dragging them',
    submitLabel: 'Send idea',
    title: 'Feature idea',
    emailRequired: false,
  },
  support: {
    toggleLabel: 'Help',
    icon: 'headset',
    helper: 'Ask anything. We reply by email.',
    messageLabel: 'How can we help',
    placeholder: "e.g. I can't sign in on my new phone",
    submitLabel: 'Send message',
    title: 'Support request',
    emailRequired: true,
  },
};

export function isValidEmail(value: string): boolean {
  const trimmed = trimSupportWhitespace(value);
  const length = codePointLength(trimmed);
  return (
    length > 0 &&
    length <= SUPPORT_EMAIL_MAX &&
    !hasSupportWhitespace(trimmed) &&
    EMAIL_SHAPE_PATTERN.test(trimmed)
  );
}

export function emailRequired(category: SupportCategory): boolean {
  return SUPPORT_CATEGORY_COPY[category].emailRequired;
}

export type SupportValidation =
  | { ok: true; value: SupportSubmission }
  | { ok: false; error: string };

const CONTEXT_KEYS: readonly (keyof SupportContext)[] = [
  'route',
  'appVersion',
  'locale',
  'timeZone',
  'viewport',
];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isSupportCategory(value: unknown): value is SupportCategory {
  return typeof value === 'string' && (SUPPORT_CATEGORIES as readonly string[]).includes(value);
}

function sanitizeContext(rawContext: unknown): SupportContext | undefined {
  if (!isRecord(rawContext)) {
    return undefined;
  }
  const result: SupportContext = {};
  let hasField = false;
  for (const key of CONTEXT_KEYS) {
    const val = rawContext[key];
    if (typeof val === 'string') {
      const cleaned = stripInvisibleAndControls(val);
      result[key] = sliceCodePoints(cleaned, CONTEXT_FIELD_MAX);
      hasField = true;
    }
  }
  return hasField ? result : undefined;
}

export function validateSupportSubmission(raw: unknown): SupportValidation {
  if (!isRecord(raw)) {
    return { ok: false, error: 'Choose a message type' };
  }

  const categoryRaw = raw.category;
  if (!isSupportCategory(categoryRaw)) {
    return { ok: false, error: 'Choose a message type' };
  }

  const messageRaw = raw.message;
  const message =
    typeof messageRaw === 'string'
      ? trimSupportWhitespace(stripInvisibleAndControls(messageRaw))
      : '';
  const messageLength = codePointLength(message);
  if (messageLength < SUPPORT_MESSAGE_MIN) {
    return { ok: false, error: 'Write a little more so we can help' };
  }
  if (messageLength > SUPPORT_MESSAGE_MAX) {
    return { ok: false, error: 'Keep it under 4000 characters' };
  }

  const rawEmail = raw.email;
  let email: string | undefined;
  if (rawEmail !== undefined && rawEmail !== null) {
    if (typeof rawEmail !== 'string') {
      return { ok: false, error: "That email doesn't look right" };
    }
    const trimmedEmail = trimSupportWhitespace(stripInvisibleAndControls(rawEmail));
    if (trimmedEmail.length > 0) {
      if (!isValidEmail(trimmedEmail)) {
        return { ok: false, error: "That email doesn't look right" };
      }
      email = trimmedEmail;
    }
  }

  if (emailRequired(categoryRaw) && email === undefined) {
    return { ok: false, error: 'Add your email so we can reply' };
  }

  const context = sanitizeContext(raw.context);
  const value: SupportSubmission = { category: categoryRaw, message };
  if (email !== undefined) {
    value.email = email;
  }
  if (context !== undefined) {
    value.context = context;
  }
  return { ok: true, value };
}
