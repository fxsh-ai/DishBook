import type { CSSProperties } from 'react';
import { createRoot } from 'react-dom/client';
import { Button } from '../../../src/components/common/Button';
import { GlassCard } from '../../../src/components/common/GlassCard';
import { Superellipse, SUPERELLIPSE_TOKEN_LG, SUPERELLIPSE_TOKEN_MD } from '../../../src/components/common/Superellipse';
import { startSquircleRuntime } from '../../../src/utils/squircleRuntime';

/**
 * The demo app's kit page (kit.html): the kit's own Superellipse, Button and GlassCard, bundled from src by
 * kitAssets.ts and rendered with the kit stylesheet and the squircle runtime, so the shape, board, control and
 * fidelity audits measure real kit components. `?flaw=a,b` plants the defects the self-tests must catch.
 */

const flaws = new Set((new URLSearchParams(window.location.search).get('flaw') ?? '').split(',').filter(Boolean));
flaws.forEach((flaw) => document.documentElement.classList.add(`flaw-${flaw}`));

function Card({ title, meta, testId, style }: { title: string; meta: string; testId: string; style?: CSSProperties }) {
  return (
    <GlassCard className="kit-card" data-testid={testId} style={style}>
      <span className="card-title">{title}</span>
      <span className="card-meta">{meta}</span>
    </GlassCard>
  );
}

function KitPage() {
  // A card that lost its fill but kept its blur and outline, beside its twin.
  const lostFill: CSSProperties | undefined = flaws.has('twin-lost') ? { background: 'none' } : undefined;
  const unblurred: CSSProperties = { backdropFilter: 'none', WebkitBackdropFilter: 'none' };
  return (
    <section className="page transition-stagger kit-enter" id="kitPage" data-page="kit" aria-label="Kit">
      <h1 className="page-title" data-ui="page-title">Kit</h1>
      <section className="group" aria-label="Cards">
        <h2 className="section-header" data-ui="section-header">Cards</h2>
        <Card title="Morning focus" meta="3 tasks left" testId="kit-card-first" />
        <Card title="Evening review" meta="Starts at 18:00" testId="kit-card-second" style={lostFill} />
        {flaws.has('unblurred-card') && <Card title="Weekly plan" meta="2 goals" testId="kit-card-unblurred" style={unblurred} />}
        {flaws.has('bare-card') && (
          <div className="kit-bare" data-testid="kit-card-bare"><span className="card-title">Bare plan</span><span className="card-meta">No surface</span></div>
        )}
      </section>
      <section className="group" aria-label="Actions">
        <h2 className="section-header" data-ui="section-header">Actions</h2>
        <div className="row kit-actions">
          <Button variant="secondary" radiusToken={flaws.has('odd-action') ? SUPERELLIPSE_TOKEN_LG : SUPERELLIPSE_TOKEN_MD}>Cancel</Button>
          <Button variant="secondary" radiusToken={SUPERELLIPSE_TOKEN_MD}>Confirm</Button>
        </div>
        <Button variant="secondary" disabled data-testid="kit-save">Save</Button>
      </section>
      <section className="group" aria-label="Details">
        <h2 className="section-header" data-ui="section-header">Details</h2>
        <div className="kit-note">A note the squircle runtime shapes</div>
        <div className="row kit-details">
          <label className="kit-check"><input type="checkbox" defaultChecked /> Remind me</label>
          <Superellipse
            className="kit-badge"
            radiusPx={flaws.has('off-token-radius') ? 9 : undefined}
            radiusToken={SUPERELLIPSE_TOKEN_MD}
            borderColor="var(--universal-glass-border-color)"
            borderWidth={1}
          >
            Daily
          </Superellipse>
        </div>
      </section>
    </section>
  );
}

const root = document.getElementById('pages');
if (!root) throw new Error('kit.html has no #pages');
createRoot(root).render(<KitPage />);
if (!flaws.has('no-runtime')) startSquircleRuntime(document.body);
