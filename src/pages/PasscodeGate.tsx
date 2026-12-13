import { useState, type FormEvent } from 'react';
import { Button } from '../components/common/Button';
import { Container } from '../components/common/Container';
import { TextField } from '../components/common/TextField';
import { Banner } from '../components/display/Banner';
import { Field, Form } from '../components/forms/Field';
import { ApiError, loginWithPasscode } from '../domain/api';
import { Lock } from '../icons';

export interface PasscodeGateProps {
  configured: boolean;
  onUnlocked: () => void;
}

export function PasscodeGate({ configured, onUnlocked }: PasscodeGateProps) {
  const [passcode, setPasscode] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!passcode.trim() || submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      await loginWithPasscode(passcode.trim());
      onUnlocked();
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message);
      } else {
        setError('Could not reach the server. Check your connection and try again.');
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="dl-gate-wrap">
      <Container variant="card" className="dl-gate-card">
        <div className="dl-gate-head">
          <img src="/icons/icon-192.png" alt="Dishbook" className="dl-gate-icon" />
          <h1 className="dl-gate-title">Dishbook</h1>
          <p className="dl-gate-sub">
            Private family restaurant and dish log. Enter your family passcode once to stay signed in on this phone.
          </p>
        </div>

        {!configured ? (
          <Banner tone="warning" title="Passcode not configured">
            Set FAMILY_PASSCODE in Cloudflare Pages settings (or .dev.vars locally) to unlock the app.
          </Banner>
        ) : (
          <Form
            onSubmit={(e) => {
              void handleSubmit(e);
            }}
          >
            <Field label="Family passcode" error={error ?? undefined}>
              <TextField
                type="password"
                autoComplete="current-password"
                placeholder="Enter family passcode"
                value={passcode}
                onChange={(e) => setPasscode(e.target.value)}
                leading={<Lock size={16} aria-hidden="true" />}
                disabled={submitting}
              />
            </Field>
            <Button
              type="submit"
              variant="primary"
              size="lg"
              loading={submitting}
              disabled={!passcode.trim()}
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
