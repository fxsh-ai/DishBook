import { useCallback, useState, type FormEvent } from 'react';
import { Button } from '../components/common/Button';
import { Container } from '../components/common/Container';
import { Banner } from '../components/display/Banner';
import { Field, Form } from '../components/forms/Field';
import { OTPField } from '../components/forms/OTPField';
import { ApiError, loginWithPasscode } from '../domain/api';

export interface PasscodeGateProps {
  configured: boolean;
  onUnlocked: () => void;
}

export function PasscodeGate({ configured, onUnlocked }: PasscodeGateProps) {
  const [passcode, setPasscode] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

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
        setPasscode('');
        if (err instanceof ApiError) {
          setError(err.message);
        } else {
          setError('Could not reach the server. Check your connection and try again.');
        }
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
          <img src="/icons/icon-192.png" alt="Dishbook" className="dl-gate-icon" />
          <h1 className="dl-gate-title">Dishbook</h1>
          <p className="dl-gate-sub">
            Enter your 4-digit family PIN once to stay signed in on this phone.
          </p>
        </div>

        {!configured ? (
          <Banner tone="warning" title="Passcode not configured">
            Set FAMILY_PASSCODE in Cloudflare Pages settings (or .dev.vars locally) to unlock the app.
          </Banner>
        ) : (
          <Form onSubmit={handleSubmit}>
            <Field label="Family PIN" error={error ?? undefined}>
              <div className="dl-otp-wrap">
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
            </Field>
            <Button
              type="submit"
              variant="primary"
              size="lg"
              loading={submitting}
              disabled={passcode.length < 4}
              className="dl-full-width"
            >
              Unlock Dishbook
            </Button>
          </Form>
        )}
      </Container>
    </main>
  );
}
