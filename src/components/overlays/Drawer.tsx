/**
 * Bottom sheet on Base UI Drawer: drag the header or any non-scrolling area down to dismiss, optional
 * snap points (or opt-in `expandable` default/full detents), and an optional background scale-back.
 * Wrap the app (or a demo frame) in
 * <Drawer.Provider><Drawer.IndentBackground /><Drawer.Indent>...</Drawer.Indent></Drawer.Provider>
 * and any open sheet inside it scales the Indent back.
 */
import { createContext, useCallback, useContext, useMemo, useState, type ComponentPropsWithoutRef, type CSSProperties, type ReactNode } from 'react';
import { Drawer as BaseDrawer } from '@base-ui/react/drawer';
import { CaretUp } from '../../icons';
import { IconButton } from '../common/IconButton';
import type { SheetDetent } from '../gestures/sheetDetents';

const EXPANDABLE_DEFAULT_SNAP = 0.56;
const EXPANDABLE_SNAP_POINTS = [EXPANDABLE_DEFAULT_SNAP, 1];

interface ExpandableDrawerContextValue {
  expandable: boolean;
  detent: SheetDetent;
  toggleDetent: () => void;
}

const ExpandableDrawerContext = createContext<ExpandableDrawerContextValue>({
  expandable: false,
  detent: 'default',
  toggleDetent: () => undefined,
});

export interface DrawerRootProps extends ComponentPropsWithoutRef<typeof BaseDrawer.Root> {
  /** Opt-in two-detent mode: opens at default height, drags up to full screen, drags down to collapse then dismiss. */
  expandable?: boolean;
  /** Controlled detent when `expandable` is true ('default' | 'full'). */
  detent?: SheetDetent;
  /** Initial detent when `expandable` is true and uncontrolled (defaults to 'default'). */
  defaultDetent?: SheetDetent;
  /** Called when an expandable drawer moves between 'default' and 'full'. */
  onDetentChange?: (detent: SheetDetent) => void;
}

function DrawerRoot({
  expandable = false,
  detent: controlledDetent,
  defaultDetent = 'default',
  onDetentChange,
  snapPoints,
  snapPoint,
  defaultSnapPoint,
  snapToSequentialPoints,
  onSnapPointChange,
  onOpenChange,
  children,
  ...rest
}: DrawerRootProps) {
  const [uncontrolledDetent, setUncontrolledDetent] = useState<SheetDetent>(defaultDetent);
  const detent = controlledDetent ?? uncontrolledDetent;

  const commitDetent = useCallback(
    (next: SheetDetent) => {
      if (controlledDetent === undefined) setUncontrolledDetent(next);
      onDetentChange?.(next);
    },
    [controlledDetent, onDetentChange],
  );

  const toggleDetent = useCallback(() => {
    commitDetent(detent === 'full' ? 'default' : 'full');
  }, [commitDetent, detent]);

  const ctx = useMemo<ExpandableDrawerContextValue>(
    () => ({ expandable, detent, toggleDetent }),
    [expandable, detent, toggleDetent],
  );

  if (!expandable) {
    return (
      <BaseDrawer.Root
        snapPoints={snapPoints}
        snapPoint={snapPoint}
        defaultSnapPoint={defaultSnapPoint}
        snapToSequentialPoints={snapToSequentialPoints}
        onSnapPointChange={onSnapPointChange}
        onOpenChange={onOpenChange}
        {...rest}
      >
        {children}
      </BaseDrawer.Root>
    );
  }

  const effectiveSnapPoints = snapPoints ?? EXPANDABLE_SNAP_POINTS;
  const fullSnap = effectiveSnapPoints[effectiveSnapPoints.length - 1] ?? 1;
  const defaultSnap = effectiveSnapPoints[0] ?? EXPANDABLE_DEFAULT_SNAP;
  const activeSnap = snapPoint !== undefined ? snapPoint : detent === 'full' ? fullSnap : defaultSnap;

  return (
    <ExpandableDrawerContext.Provider value={ctx}>
      <BaseDrawer.Root
        snapPoints={effectiveSnapPoints}
        snapPoint={activeSnap}
        snapToSequentialPoints={snapToSequentialPoints ?? true}
        onSnapPointChange={(nextSnap, details) => {
          onSnapPointChange?.(nextSnap, details);
          if (nextSnap === null) return;
          const nextDetent: SheetDetent = nextSnap === fullSnap ? 'full' : 'default';
          if (nextDetent !== detent) commitDetent(nextDetent);
        }}
        onOpenChange={(nextOpen, details) => {
          if (!nextOpen && controlledDetent === undefined) setUncontrolledDetent(defaultDetent);
          onOpenChange?.(nextOpen, details);
        }}
        {...rest}
      >
        {children}
      </BaseDrawer.Root>
    </ExpandableDrawerContext.Provider>
  );
}

interface ContentProps {
  children: ReactNode;
  className?: string;
  style?: CSSProperties;
}

function DrawerContent({ children, className = '', style }: ContentProps) {
  const { expandable, detent } = useContext(ExpandableDrawerContext);
  return (
    <BaseDrawer.Portal>
      <BaseDrawer.Backdrop className="ov-backdrop" data-sheet="" />
      <BaseDrawer.Viewport className="ov-sheet-viewport">
        <BaseDrawer.Popup
          className={`ov-sheet squircle-lg ${className}`.trim()}
          style={style}
          data-expandable={expandable ? '' : undefined}
          data-detent={expandable ? detent : undefined}
        >
          {children}
        </BaseDrawer.Popup>
      </BaseDrawer.Viewport>
    </BaseDrawer.Portal>
  );
}

function DrawerExpandButton() {
  const { expandable, detent, toggleDetent } = useContext(ExpandableDrawerContext);
  if (!expandable) return null;
  return (
    <IconButton
      icon={<CaretUp size={18} aria-hidden="true" />}
      iconRotation={detent === 'full' ? 180 : 0}
      label={detent === 'full' ? 'Collapse sheet' : 'Expand sheet'}
      variant="plain"
      size="sm"
      onClick={toggleDetent}
    />
  );
}

/** Grabber plus a title row; pass a Drawer.Close as `action` for a trailing Done. The header is the drag area that never scrolls. */
function DrawerHeader({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="ov-sheet-header">
      <div className="ov-sheet-grabber" aria-hidden="true" />
      <div className="ov-sheet-header-row">
        {children}
        <div className="ov-sheet-header-actions">
          <DrawerExpandButton />
          {action}
        </div>
      </div>
    </div>
  );
}

/** Scrollable body. BaseDrawer.Content keeps text selectable with a mouse instead of starting a drag. */
function DrawerBody({ children }: { children: ReactNode }) {
  return <BaseDrawer.Content className="ov-sheet-body">{children}</BaseDrawer.Content>;
}

function DrawerTitle({ children }: { children: ReactNode }) {
  return <BaseDrawer.Title className="ov-title">{children}</BaseDrawer.Title>;
}
function DrawerDescription({ children }: { children: ReactNode }) {
  return <BaseDrawer.Description className="ov-description">{children}</BaseDrawer.Description>;
}

function DrawerIndent({ children }: { children: ReactNode }) {
  return <BaseDrawer.Indent className="ov-indent">{children}</BaseDrawer.Indent>;
}
/** Tracks open sheets and paints the dark layer the indented content scales back over. */
function DrawerProvider({ children }: { children: ReactNode }) {
  return (
    <BaseDrawer.Provider>
      <div className="ov-indent-frame">
        <BaseDrawer.IndentBackground className="ov-indent-background" />
        {children}
      </div>
    </BaseDrawer.Provider>
  );
}

/**
 * @example
 * <Drawer.Root expandable>
 *   <Drawer.Trigger render={<Button>Open</Button>} />
 *   <Drawer.Content>
 *     <Drawer.Header><Drawer.Title>Details</Drawer.Title></Drawer.Header>
 *     <Drawer.Body>...</Drawer.Body>
 *   </Drawer.Content>
 * </Drawer.Root>
 */
export const Drawer = {
  Root: DrawerRoot,
  Trigger: BaseDrawer.Trigger,
  Close: BaseDrawer.Close,
  Content: DrawerContent,
  Header: DrawerHeader,
  Body: DrawerBody,
  Title: DrawerTitle,
  Description: DrawerDescription,
  Provider: DrawerProvider,
  Indent: DrawerIndent,
};
