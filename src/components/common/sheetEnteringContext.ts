import { createContext, useContext } from 'react';

/** True while an enclosing modal/sheet is playing its initial open motion (UI-SHEET-4). */
export const SheetEnteringContext = createContext(false);

export function useIsSheetEntering(): boolean {
  return useContext(SheetEnteringContext);
}
