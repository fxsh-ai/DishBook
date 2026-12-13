import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { useAnimate } from 'motion/react';
import { durations, easeOut, useReducedMotionSetting } from '../animations/motion';
import { Container } from '../components/common/Container';
import { Banner } from '../components/display/Banner';
import { Form } from '../components/forms/Field';
import { OTPField } from '../components/forms/OTPField';
import { ApiError, loginWithPasscode } from '../domain/api';

export interface PasscodeGateProps {
  configured: boolean;
  onUnlocked: () => void;
}

/** Horizontal offsets (px) for the wrong-PIN shake. */
const SHAKE_X = [0, -10, 10, -6, 6, 0];

export function PasscodeGate({ configured, onUnlocked }: PasscodeGateProps) {
  const [passcode, setPasscode] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Bumped on every rejection so the shake replays even when the message text repeats.
  const [attempt, setAttempt] = useState(0);
  const [scope, animate] = useAnimate<HTMLDivElement>();
  const reduceMotion = useReducedMotionSetting();

  // After a rejection the field re-enables empty: shake it and put the caret back in the first box.
  useEffect(() => {
    if (attempt === 0 || submitting) return;
    scope.current.querySelector<HTMLInputElement>('input')?.focus();
    if (!reduceMotion) void animate(scope.current, { x: SHAKE_X }, { duration: durations.slow / 1000, ease: easeOut });
  }, [attempt, submitting, reduceMotion, animate, scope]);

  const submitCode = useCallback(
    async (code: string) => {
      const trimmed = code.trim();
      if (trimmed.length < 4 || submitting) return;
      setSubmitting(true);
      setError(null);
      try {
        await loginWithPasscode(trimmed);
        onUnlocked();
      } catch (err) {
        // The boxes clear and stay neutral; the message below carries the error, so the focused
        // slot never shows a danger edge and a focus ring at once.
        setPasscode('');
        setAttempt((n) => n + 1);
        setError(
          err instanceof ApiError ? err.message : 'Could not reach the server. Check your connection and try again.',
        );
      } finally {
        setSubmitting(false);
      }
    },
    [onUnlocked, submitting],
  );

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    void submitCode(passcode);
  }

  return (
    <main className="dl-gate-wrap">
      <Container variant="card" className="dl-gate-card">
        <div className="dl-gate-head">
          <img src="/icons/icon-192.png" alt="" className="dl-gate-icon" />
          <h1 className="dl-gate-title">Dishbook</h1>
          <p className="dl-gate-sub">Enter the family PIN. This phone stays signed in.</p>
        </div>

        {!configured ? (
          <Banner tone="warning" title="Passcode not configured">
            Set FAMILY_PASSCODE in Cloudflare Pages settings (or .dev.vars locally) to unlock the app.
          </Banner>
        ) : (
          <Form onSubmit={handleSubmit}>
            <div ref={scope} className="dl-otp-wrap">
              <OTPField
                length={4}
                aria-label="Family PIN"
                value={passcode}
                onValueChange={(next) => {
                  setPasscode(next);
                  if (error) setError(null);
                }}
                onValueComplete={(code) => {
                  void submitCode(code);
                }}
                disabled={submitting}
              />
            </div>
            <p className="dl-gate-error" role="alert" data-tone={error ? 'danger' : undefined}>
              {error ?? (submitting ? 'Checking...' : '')}
            </p>
          </Form>
        )}
      </Container>
    </main>
  );
}
