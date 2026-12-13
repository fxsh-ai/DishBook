/**
 * ExpandableCard: a card that grows into a full detail view in place (shared layout animation),
 * then shrinks back into its slot. The detail is a Base UI modal dialog: it owns focus entry and
 * return, the Tab trap, inert background, scroll lock, Escape and outside press. Motion owns the
 * morph through the render prop; AnimatePresence keeps the portal mounted until the exit ends.
 * Reduced motion swaps the morph for a fade.
 */
import { useId, useRef, useState, type ReactNode } from 'react';
import { Dialog } from '@base-ui/react/dialog';
import { AnimatePresence, motion } from 'motion/react';
import { effects, spatial, useReducedMotionSetting } from '../../animations/motion';
import { CloseButton } from '../common/CloseButton';

export interface ExpandableCardProps {
  /** Dialog name and the card's accessible name. */
  title: string;
  /** Hero content: shown on the card and at the top of the detail view. */
  preview: ReactNode;
  /** Body revealed below the hero once expanded. */
  children: ReactNode;
  className?: string;
}

export function ExpandableCard({ title, preview, children, className = '' }: ExpandableCardProps) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [slotHeight, setSlotHeight] = useState<number | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const closeRef = useRef<HTMLDivElement>(null);
  const actionsRef = useRef<Dialog.Root.Actions | null>(null);
  const reduceMotion = useReducedMotionSetting();
  const layoutId = reduceMotion ? undefined : `${id}-surface`;
  const heroLayoutId = reduceMotion ? undefined : `${id}-hero`;

  const onOpenChange = (next: boolean, details: Dialog.Root.ChangeEventDetails) => {
    // The slot keeps the card's height while the card itself flies out, so the page does not reflow.
    if (next) setSlotHeight(triggerRef.current?.offsetHeight ?? null);
    // Motion runs the exit; Base UI would otherwise hide the popup before AnimatePresence finishes.
    else details.preventUnmountOnClose();
    setOpen(next);
  };

  const onExitComplete = () => {
    setSlotHeight(null);
    actionsRef.current?.unmount();
  };

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange} actionsRef={actionsRef}>
      <Dialog.Trigger
        ref={triggerRef}
        className={`expandable-card-slot ${className}`.trim()}
        style={open && slotHeight ? { height: slotHeight } : undefined}
        aria-label={title}
      >
        {!open ? (
          <motion.span layoutId={layoutId} className="expandable-card shape-squircle--card" transition={spatial.default}>
            <motion.span layoutId={heroLayoutId} className="expandable-card-hero" transition={spatial.default}>
              {preview}
            </motion.span>
          </motion.span>
        ) : null}
      </Dialog.Trigger>
      <AnimatePresence onExitComplete={onExitComplete}>
        {open ? (
          <Dialog.Portal keepMounted key="detail">
            <Dialog.Backdrop
              className="expandable-detail-scrim"
              data-testid="expandable-scrim"
              render={<motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={effects.default} />}
            />
            <Dialog.Viewport className="expandable-detail-layer">
              <Dialog.Popup
                aria-label={title}
                initialFocus={() => closeRef.current?.querySelector('button') ?? true}
                finalFocus={triggerRef}
                className="expandable-detail shape-squircle--sheet"
                render={<motion.div layoutId={layoutId} transition={spatial.default} />}
              >
                <motion.div layoutId={heroLayoutId} className="expandable-card-hero expandable-detail-hero" transition={spatial.default}>
                  {preview}
                </motion.div>
                <motion.div
                  className="expandable-detail-body"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0, transition: effects.snappy }}
                  transition={effects.gentle}
                >
                  {children}
                </motion.div>
                <div ref={closeRef} className="expandable-detail-close">
                  <CloseButton onClick={() => actionsRef.current?.close()} ariaLabel={`Close ${title}`} />
                </div>
              </Dialog.Popup>
            </Dialog.Viewport>
          </Dialog.Portal>
        ) : null}
      </AnimatePresence>
    </Dialog.Root>
  );
}
