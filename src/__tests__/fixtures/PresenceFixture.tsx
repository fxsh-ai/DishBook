import { useState, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { AnimatePresence, motion } from 'motion/react';
import { Collapsible, CollapsibleRoot } from '../../components/navigation/Collapsible';
import { GlassCard } from '../../components/common/GlassCard';
import { Presence } from '../../components/common/Presence';
import { BlurCrossfade } from '../../components/motion/BlurCrossfade';

/**
 * Dev-only page (`?presence-fixture=1`) with elements that appear and disappear
 * in known ways. The presence self-test requires the recorder to flag the
 * instant ones (a, b, e, i) and to pass the animated ones (c, d, f, g, h, j). Never
 * "fix" the instant cases. g fades a wrapper around glass (blur cut, warns); j fades
 * the glass surface itself (blur kept, no warning);
 *
 * l, n and o are planted flashes for the flash recorder: l turns a box red for two frames
 * (flicker), n hides the whole page for two frames (blank frame), o paints a stray box for two
 * frames (double render). m pulses a box smoothly out and back and must not count as a flicker.
 * p swaps content inside a box that exits at the same moment: only the box's exit is judged,
 * not the swap it cut short. q is g inside a page layer that is switching pages: the cut belongs to
 * the page navigation and is not warned about. r removes an invisible hit area at once: it paints
 * nothing, so there is nothing to animate. s swaps two sparse layouts (small glass cards spread
 * over a tall layer); the cards fade themselves and the layer counts as fading with them.
 */

/** Runs `undo` two animation frames after `apply`, so the planted state is painted and then reverted. */
function forTwoFrames(apply: () => void, undo: () => void) {
  flushSync(apply);
  requestAnimationFrame(() => requestAnimationFrame(() => flushSync(undo)));
}
const box = { height: 44, width: 220, borderRadius: 12, background: 'rgba(255,255,255,0.25)', color: '#fff', padding: 10 } as const;
const fade = { duration: 0.32, ease: [0.16, 1, 0.3, 1] } as const;

function Row({ id, button, onClick, children }: { id: string; button: string; onClick: () => void; children: ReactNode }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 12, minHeight: 64 }}>
      <button type="button" data-testid={`trigger-${id}`} onClick={onClick} style={{ padding: '8px 12px', color: '#fff', background: 'rgba(255,255,255,0.15)', borderRadius: 10, width: 150 }}>{button}</button>
      <div style={{ width: 240 }}>{children}</div>
    </div>
  );
}

export function PresenceFixture() {
  const [a, setA] = useState(false);
  const [b, setB] = useState(true);
  const [c, setC] = useState(false);
  const [d, setD] = useState(true);
  const [e, setE] = useState(true);
  const [f, setF] = useState(false);
  const [g, setG] = useState(false);
  const [h, setH] = useState(0);
  const [i, setI] = useState(0);
  const [j, setJ] = useState(false);
  const [l, setL] = useState(false);
  const [m, setM] = useState(false);
  const [n, setN] = useState(false);
  const [o, setO] = useState(false);
  const [p, setP] = useState({ shown: true, key: 0 });
  const [q, setQ] = useState(false);
  const [r, setR] = useState(true);
  const [sKey, setSKey] = useState(0);

  return (
    <div style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 6, color: '#fff', visibility: n ? 'hidden' : 'visible' }}>
      <Row id="a" button="Mount instantly" onClick={() => setA((v) => !v)}>
        {a && <div data-testid="case-a" style={box}>mounted instantly</div>}
      </Row>
      <Row id="b" button="Unmount instantly" onClick={() => setB(false)}>
        {b && <div data-testid="case-b" style={box}>unmounts instantly</div>}
      </Row>
      <Row id="c" button="Mount animated" onClick={() => setC((v) => !v)}>
        {c && <motion.div data-testid="case-c" style={box} initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={fade}>mounts animated</motion.div>}
      </Row>
      <Row id="d" button="Exit animated" onClick={() => setD(false)}>
        <AnimatePresence>
          {d && <motion.div key="d" data-testid="case-d" style={box} initial={false} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -14 }} transition={fade}>exits animated</motion.div>}
        </AnimatePresence>
      </Row>
      <Row id="e" button="Toggle display" onClick={() => setE((v) => !v)}>
        <div data-testid="case-e" style={{ ...box, display: e ? 'block' : 'none' }}>display toggled</div>
      </Row>
      <Row id="f" button="Toggle accordion" onClick={() => setF((v) => !v)}>
        <CollapsibleRoot open={f}>
          <Collapsible>
            <div data-testid="case-f" style={{ ...box, height: 60 }}>accordion body</div>
          </Collapsible>
        </CollapsibleRoot>
      </Row>
      <Row id="g" button="Fade glass" onClick={() => setG((v) => !v)}>
        {g && (
          <motion.div data-testid="case-g" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={fade}>
            <GlassCard style={box}>glass faded by opacity</GlassCard>
          </motion.div>
        )}
      </Row>
      <Row id="h" button="Crossfade swap" onClick={() => setH((v) => v + 1)}>
        <BlurCrossfade swapKey={h}>
          <div className="entrance" data-testid="case-h" style={box}>{`swap content ${h}`}</div>
        </BlurCrossfade>
      </Row>
      <Row id="i" button="Instant swap" onClick={() => setI((v) => v + 1)}>
        {/* Same layer structure, but the content has no animation: the swap is a hard cut. */}
        <div className="tab-crossfade-container">
          <div key={i} className="tab-crossfade-layer tab-crossfade-incoming" data-testid="case-i">
            <div style={box}>{`hard cut ${i}`}</div>
          </div>
        </div>
      </Row>
      <Row id="j" button="Fade glass itself" onClick={() => setJ((v) => !v)}>
        {j && (
          <motion.div
            data-testid="case-j"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={fade}
            style={{ ...box, background: 'rgba(255,255,255,0.12)', backdropFilter: 'blur(20px)', WebkitBackdropFilter: 'blur(20px)' }}
          >
            glass fading its own opacity
          </motion.div>
        )}
      </Row>
      <Row id="l" button="Flicker" onClick={() => forTwoFrames(() => setL(true), () => setL(false))}>
        <div data-testid="case-l" style={{ ...box, background: l ? 'rgb(220,30,30)' : box.background }}>flickers red</div>
      </Row>
      <Row id="m" button="Smooth pulse" onClick={() => setM(true)}>
        <div
          data-testid="case-m"
          style={{ ...box, opacity: m ? 0.2 : 1, transition: 'opacity 250ms ease-in-out' }}
          onTransitionEnd={() => setM(false)}
        >
          pulses smoothly
        </div>
      </Row>
      <Row id="n" button="Blank frame" onClick={() => forTwoFrames(() => setN(true), () => setN(false))}>
        <div style={box}>page blanks</div>
      </Row>
      <Row id="p" button="Swap while exiting" onClick={() => setP((v) => ({ shown: false, key: v.key + 1 }))}>
        {/* Presence keeps rendering its children while it exits, like the shared Modal. */}
        <AnimatePresence>
          {p.shown && (
            <Presence key="p">
              <div data-testid="case-p">
                <BlurCrossfade swapKey={p.key}>
                  <div style={box}>{`exiting swap ${p.key}`}</div>
                </BlurCrossfade>
              </div>
            </Presence>
          )}
        </AnimatePresence>
      </Row>
      <Row id="q" button="Fade glass in a page switch" onClick={() => setQ((v) => !v)}>
        <div className="page-transition-layer transition-anim-page-entering">
          {q && (
            <motion.div data-testid="case-q" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={fade}>
              <GlassCard style={box}>glass faded during a page switch</GlassCard>
            </motion.div>
          )}
        </div>
      </Row>
      <Row id="r" button="Drop hit area" onClick={() => setR((v) => !v)}>
        {r && <div data-testid="case-r" style={{ width: 20, height: 44 }} />}
      </Row>
      <Row id="s" button="Swap sparse layout" onClick={() => setSKey((v) => v + 1)}>
        <AnimatePresence mode="popLayout" initial={false}>
          <Presence key={sKey} kind="glass" style={{ width: '100%' }}>
            <div data-testid="case-s" style={{ display: 'flex', flexDirection: 'column', alignItems: sKey % 2 ? 'flex-end' : 'flex-start', gap: 80 }}>
              <GlassCard style={{ ...box, width: 90 }}>{`card ${sKey}`}</GlassCard>
              <GlassCard style={{ ...box, width: 90 }}>second</GlassCard>
            </div>
          </Presence>
        </AnimatePresence>
      </Row>
      <Row id="o" button="Stray render" onClick={() => forTwoFrames(() => setO(true), () => setO(false))}>
        {o && <div data-testid="case-o" style={box}>stray render</div>}
      </Row>
    </div>
  );
}
