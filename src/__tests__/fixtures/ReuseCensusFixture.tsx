import { useState } from 'react';
import { PencilSimple } from '../../icons';
import { Button } from '../../components/common/Button';
import { Container } from '../../components/common/Container';
import { GlassCard } from '../../components/common/GlassCard';
import { SegmentedToggle } from '../../components/common/SegmentedToggle';

/**
 * Dev-only page (`?reuse-fixture=1`) with deliberately hand-built duplicates of
 * shared components. The reuse census self-test must flag every planted item
 * and must not flag the real shared components. Never "fix" this file.
 */
const noop = () => {};
const cardBox = { display: 'flex', alignItems: 'center', gap: 10, height: 64, padding: '0 16px', borderRadius: 16, color: '#fff' } as const;

/**
 * Board self-test (e2e/boardSelfTest.spec.ts): one correct board and three that
 * must be reported: no fill at all, blur killed by an ancestor with opacity < 1,
 * and a twin that lost its fill while its sibling kept it.
 */
function BoardSelfTestCards() {
  const content = (name: string) => (<><span>{name}</span><span>card detail</span></>);
  return (
    <div data-testid="board-section" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <GlassCard data-testid="real-board" style={cardBox}>{content('Real board')}</GlassCard>
      <div data-testid="planted-bare" style={cardBox}>{content('Planted bare')}</div>
      <div style={{ opacity: 0.99 }}>
        <GlassCard data-testid="planted-unblurred" style={cardBox}>{content('Planted unblurred')}</GlassCard>
      </div>
      <div data-testid="planted-twins" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <GlassCard data-testid="planted-twin-kept" style={cardBox}>{content('Twin kept')}</GlassCard>
        <GlassCard data-testid="planted-twin-lost" style={{ ...cardBox, background: 'none' }}>{content('Twin lost')}</GlassCard>
      </div>
    </div>
  );
}

const pillBase = { padding: '8px 16px', borderRadius: 18, border: '1px solid rgba(255,255,255,0.2)', color: '#fff', fontSize: 14, cursor: 'pointer' } as const;

export function ReuseCensusFixture() {
  const [mode, setMode] = useState('0');
  const [real, setReal] = useState('a');
  const [pairOpen, setPairOpen] = useState(true);
  return (
    <div style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 14, color: '#fff' }}>
      <SegmentedToggle
        options={[{ value: 'a', label: 'Real A' }, { value: 'b', label: 'Real B' }]}
        value={real}
        onChange={setReal}
      />
      <div data-testid="planted-toggle" style={{ display: 'flex', gap: 6 }}>
        {['One', 'Two', 'Three'].map((label, i) => (
          <button
            key={label}
            className={mode === String(i) ? 'active' : ''}
            onClick={() => setMode(String(i))}
            style={{ ...pillBase, background: mode === String(i) ? 'rgba(255,255,255,0.35)' : 'rgba(255,255,255,0.06)', fontWeight: mode === String(i) ? 700 : 400 }}
          >
            {label}
          </button>
        ))}
      </div>

      <Button variant="secondary" onClick={noop}>Real Save</Button>
      <GlassCard as="button" onClick={noop} style={{ padding: '10px 20px', borderRadius: 14, fontSize: 15, fontWeight: 600 }}>Planted Save</GlassCard>

      {['Alpha', 'Beta', 'Gamma'].map((t) => (
        <div
          key={t}
          data-testid="planted-row"
          style={{ display: 'flex', alignItems: 'center', gap: 10, height: 56, padding: '0 16px', borderRadius: 16, background: 'rgba(255,255,255,0.08)', border: '1px solid rgba(255,255,255,0.15)' }}
        >
          <span>{t}</span>
          <span style={{ opacity: 0.6 }}>row detail</span>
        </div>
      ))}

      <input className="auth-input" placeholder="Planted raw input" style={{ padding: 10, borderRadius: 12, border: '1px solid rgba(255,255,255,0.3)', background: 'rgba(255,255,255,0.1)', color: '#fff' }} />

      <span data-testid="planted-badge" style={{ alignSelf: 'flex-start', padding: '2px 10px', fontSize: 12, borderRadius: 999, background: 'rgba(80,200,120,0.4)' }}>Planted badge</span>
      <Container variant="badge" data-testid="real-badge">Real badge</Container>

      {/* Legit: a two-button action pair whose click closes the surface is not a toggle. */}
      {pairOpen && (
        <div style={{ display: 'flex', gap: 8 }}>
          <Button variant="secondary" onClick={() => setPairOpen(false)}>Real Dismiss</Button>
          <Button variant="primary" onClick={() => setPairOpen(false)}>Real Keep</Button>
        </div>
      )}

      <div data-testid="planted-icon-box" style={{ width: 36, height: 36, display: 'flex', alignItems: 'center', justifyContent: 'center', borderRadius: 10, background: 'rgba(255,255,255,0.12)' }}>
        <PencilSimple size={16} />
      </div>
      <Button variant="secondary" size="sm" icon={<PencilSimple size={14} />} aria-label="Real icon button" onClick={noop} style={{ width: 36, minHeight: 36, height: 36, padding: 0 }} />

      <BoardSelfTestCards />

      <div data-testid="planted-overlay" style={{ position: 'fixed', right: 8, bottom: 8, width: 300, height: 120, zIndex: 50, borderRadius: 18, background: 'rgba(0,0,0,0.7)', border: '1px solid rgba(255,255,255,0.2)' }}>Planted overlay</div>
    </div>
  );
}
