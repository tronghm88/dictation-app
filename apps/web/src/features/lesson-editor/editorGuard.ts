import { createContext, useContext, useEffect } from 'react';

/**
 * Saves the open section's draft for the unsaved-changes guard (FR-011): resolves `true` when the
 * draft is saved, `false` when it is not (the section shows why).
 */
export type SaveHandler = () => Promise<boolean>;

/** Given by `EditorPage`; a section registers its save so "Lưu" in the guard dialog can call it. */
export const EditorGuardContext = createContext<((handler: SaveHandler | null) => void) | null>(null);

/** Registers `handler` as the open section's save while the section is mounted. */
export function useRegisterSave(handler: SaveHandler): void {
  const register = useContext(EditorGuardContext);
  useEffect(() => {
    if (!register) return undefined;
    register(handler);
    return () => register(null);
  }, [register, handler]);
}
