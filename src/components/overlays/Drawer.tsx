/**
 * Bottom sheet on Base UI Drawer: drag the header or any non-scrolling area down to dismiss, optional
 * snap points, and an optional background scale-back. Wrap the app (or a demo frame) in
 * <Drawer.Provider><Drawer.IndentBackground /><Drawer.Indent>...</Drawer.Indent></Drawer.Provider>
 * and any open sheet inside it scales the Indent back.
 */
import type { CSSProperties, ReactNode } from 'react';
import { Drawer as BaseDrawer } from '@base-ui/react/drawer';

interface ContentProps {
  children: ReactNode;
  className?: string;
  style?: CSSProperties;
}

function DrawerContent({ children, className = '', style }: ContentProps) {
  return (
    <BaseDrawer.Portal>
      <BaseDrawer.Backdrop className="ov-backdrop" data-sheet="" />
      <BaseDrawer.Viewport className="ov-sheet-viewport">
        <BaseDrawer.Popup className={`ov-sheet squircle-lg ${className}`.trim()} style={style}>
          {children}
        </BaseDrawer.Popup>
      </BaseDrawer.Viewport>
    </BaseDrawer.Portal>
  );
}

/** Grabber plus a title row; pass a Drawer.Close as `action` for a trailing Done. The header is the drag area that never scrolls. */
function DrawerHeader({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="ov-sheet-header">
      <div className="ov-sheet-grabber" aria-hidden="true" />
      <div className="ov-sheet-header-row">
        {children}
        {action}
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
 * <Drawer.Root snapPoints={['20rem', 1]}>
 *   <Drawer.Trigger render={<Button>Open</Button>} />
 *   <Drawer.Content>
 *     <Drawer.Header><Drawer.Title>Details</Drawer.Title></Drawer.Header>
 *     <Drawer.Body>...</Drawer.Body>
 *   </Drawer.Content>
 * </Drawer.Root>
 */
export const Drawer = {
  Root: BaseDrawer.Root,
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
