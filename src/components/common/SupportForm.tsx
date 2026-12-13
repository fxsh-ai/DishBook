/**
 * SupportForm.tsx — Shared support & feedback form body and confirmation state.
 */

import React, { useEffect, useId, useRef, useState } from 'react';
import { AnimatePresence } from 'motion/react';
import { Bug, Check, Headset, Lightbulb, type Icon } from '../../icons';
import { Button } from './Button';
import { Presence } from './Presence';
import { SegmentedToggle } from './SegmentedToggle';
import type { ToggleOption } from './segmentedToggleTypes';
import { BlurCrossfade } from '../motion/BlurCrossfade';
import { TextField } from './TextField';
import {
  SUPPORT_CATEGORIES,
  SUPPORT_CATEGORY_COPY,
  SUPPORT_MESSAGE_MAX,
  SUPPORT_MESSAGE_MIN,
  validateSupportSubmission,
  type SupportCategory,
  type SupportContext,
  type SupportSubmission,
} from '../../lib/support/supportTypes';

const COUNTER_SHOW_THRESHOLD = 3500;
const SUCCESS_ICON_SIZE = 24;

const FORM_PHASES = {
  EDITING: 'editing',
  SENDING: 'sending',
  SUCCESS: 'success',
} as const;

type FormPhase = (typeof FORM_PHASES)[keyof typeof FORM_PHASES];

const SUPPORT_VIEWS = {
  FORM: 'form',
  SUCCESS: 'success',
} as const;

type SupportView = (typeof SUPPORT_VIEWS)[keyof typeof SUPPORT_VIEWS];

export interface SupportFormProps {
  initialCategory?: SupportCategory;
  defaultEmail?: string;
  placeholders?: Partial<Record<SupportCategory, string>>;
  onSubmit: (submission: SupportSubmission) => Promise<void>;
  onDone: () => void;
}

const CATEGORY_ICONS: Record<SupportCategory, Icon> = {
  bug: Bug,
  feature: Lightbulb,
  support: Headset,
};

const CATEGORY_OPTIONS: ToggleOption<SupportCategory>[] = SUPPORT_CATEGORIES.map((id) => ({
  value: id,
  label: SUPPORT_CATEGORY_COPY[id].toggleLabel,
  icon: CATEGORY_ICONS[id],
}));

function collectClientContext(): SupportContext | undefined {
  if (typeof window === 'undefined') {
    return undefined;
  }
  return {
    route: window.location.pathname,
    locale: typeof navigator !== 'undefined' ? navigator.language : undefined,
    timeZone: typeof Intl !== 'undefined' ? Intl.DateTimeFormat().resolvedOptions().timeZone : undefined,
    viewport: `${window.innerWidth}x${window.innerHeight}`,
  };
}

function successMessageFor(category: SupportCategory, submittedEmail: string | null): string {
  if (category === 'bug') {
    return "We'll look into it.";
  }
  if (category === 'feature') {
    return 'Every idea gets read.';
  }
  return submittedEmail !== null ? `We'll reply to ${submittedEmail}.` : 'Thanks for reaching out.';
}

export const SupportForm: React.FC<SupportFormProps> = ({
  initialCategory = 'bug',
  defaultEmail = '',
  placeholders,
  onSubmit,
  onDone,
}) => {
  const [category, setCategory] = useState<SupportCategory>(initialCategory);
  const [message, setMessage] = useState('');
  const [email, setEmail] = useState(defaultEmail);
  const [error, setError] = useState<string | null>(null);
  const [submissionState, setSubmissionState] = useState<{
    phase: FormPhase;
    submittedEmail: string | null;
  }>({ phase: FORM_PHASES.EDITING, submittedEmail: null });

  const emailId = useId();
  const successTitleRef = useRef<HTMLHeadingElement | null>(null);

  useEffect(() => {
    if (submissionState.phase === FORM_PHASES.SUCCESS) {
      successTitleRef.current?.focus();
    }
  }, [submissionState.phase]);

  const copy = SUPPORT_CATEGORY_COPY[category];
  const messageLength = message.length;
  const trimmedLength = message.trim().length;
  const sending = submissionState.phase === FORM_PHASES.SENDING;
  const viewKey: SupportView =
    submissionState.phase === FORM_PHASES.SUCCESS ? SUPPORT_VIEWS.SUCCESS : SUPPORT_VIEWS.FORM;

  // Any edit clears the last error; React skips the render when it is already null.
  const handleCategoryChange = (next: SupportCategory) => {
    setCategory(next);
    setError(null);
  };
  const handleMessageChange = (event: React.ChangeEvent<HTMLTextAreaElement>) => {
    setMessage(event.target.value);
    setError(null);
  };
  const handleEmailChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    setEmail(event.target.value);
    setError(null);
  };

  async function submitForm(): Promise<void> {
    const context = collectClientContext();
    const validation = validateSupportSubmission({
      category,
      message,
      email,
      context,
    });
    if (!validation.ok) {
      setError(validation.error);
      return;
    }

    setError(null);
    setSubmissionState({ phase: FORM_PHASES.SENDING, submittedEmail: null });
    try {
      await onSubmit(validation.value);
      setSubmissionState({
        phase: FORM_PHASES.SUCCESS,
        submittedEmail: validation.value.email ?? null,
      });
    } catch (err) {
      const nextError =
        err instanceof Error && err.message.trim().length > 0
          ? err.message
          : 'Could not send your message. Please try again.';
      setError(nextError);
      setSubmissionState({ phase: FORM_PHASES.EDITING, submittedEmail: null });
    }
  }

  const handleFormSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void submitForm();
  };

  return (
    <BlurCrossfade swapKey={viewKey}>
      {viewKey === SUPPORT_VIEWS.SUCCESS ? (
          <div className="kit-support__success">
            <div className="kit-support__success-badge" aria-hidden="true">
              <Check size={SUCCESS_ICON_SIZE} weight="bold" />
            </div>
            <h2 ref={successTitleRef} tabIndex={-1} className="kit-support__success-title">
              Thanks, we got it
            </h2>
            <p className="kit-support__success-body">
              {successMessageFor(category, submissionState.submittedEmail)}
            </p>
            <Button type="button" variant="primary" size="lg" className="kit-support__done-btn" onClick={onDone}>
              Done
            </Button>
          </div>
        ) : (
          <form className="kit-support" onSubmit={handleFormSubmit} noValidate>
            <SegmentedToggle
              options={CATEGORY_OPTIONS}
              value={category}
              onChange={handleCategoryChange}
              ariaLabel="Message type"
              className="kit-support__toggle"
            />
            <p className="kit-support__helper" aria-live="polite">{copy.helper}</p>
            <div className="kit-support__field-group">
              <TextField
                multiline
                rows={5}
                maxLength={SUPPORT_MESSAGE_MAX}
                value={message}
                onChange={handleMessageChange}
                aria-label={copy.messageLabel}
                placeholder={placeholders?.[category] ?? copy.placeholder}
              />
              <AnimatePresence initial={false}>
                {messageLength > COUNTER_SHOW_THRESHOLD && (
                  <Presence key="support-counter" expand collapse>
                    <p className="kit-support__counter">{messageLength}/{SUPPORT_MESSAGE_MAX}</p>
                  </Presence>
                )}
              </AnimatePresence>
            </div>
            <div className="kit-support__field-group">
              <label className="kit-support__label" htmlFor={emailId}>
                {copy.emailRequired ? 'Email (required)' : 'Email (optional)'}
              </label>
              <TextField
                id={emailId}
                type="email"
                autoComplete="email"
                inputMode="email"
                placeholder="you@example.com"
                value={email}
                onChange={handleEmailChange}
              />
              <AnimatePresence initial={false}>
                {!copy.emailRequired && (
                  <Presence key="support-email-caption" expand collapse>
                    <p className="kit-support__caption">Add it if you&apos;d like a reply.</p>
                  </Presence>
                )}
              </AnimatePresence>
            </div>
            <AnimatePresence initial={false}>
              {error !== null && (
                <Presence key="support-error" expand collapse>
                  <p role="alert" className="kit-support__error">{error}</p>
                </Presence>
              )}
            </AnimatePresence>
            <Button
              type="submit"
              variant="primary"
              size="lg"
              className="kit-support__submit"
              disabled={sending || trimmedLength < SUPPORT_MESSAGE_MIN}
              loading={sending}
              aria-busy={sending || undefined}
            >
              {sending ? 'Sending\u2026' : copy.submitLabel}
            </Button>
          </form>
        )
      }
    </BlurCrossfade>
  );
};
