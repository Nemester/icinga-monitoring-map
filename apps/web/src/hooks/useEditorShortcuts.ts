import { useEffect, useRef } from 'react';

export interface EditorShortcutActions {
  save(): void;
  undo(): void;
  redo(): void;
  /** Copies the selection; false when nothing was copied. */
  copy(): boolean;
  /** Deletes the selection. */
  remove(): void;
  paste(): void;
  duplicate(): void;
  selectAll(): void;
  /** True when canvas nodes are selected (copy and cut need a selection). */
  hasSelection(): boolean;
}

const isTextField = (t: HTMLElement) =>
  t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable;

/**
 * Ctrl/Cmd shortcuts of the editor: S saves (everywhere); Z/Shift+Z/Y undo and
 * redo; C, X, V, D and A copy, cut, paste, duplicate and select all on the
 * canvas. Text fields keep their own shortcuts. `editing` false (e.g. while a
 * version preview covers the canvas) disables everything but save.
 */
export function useEditorShortcuts(actions: EditorShortcutActions, editing: boolean): void {
  // The latest actions, without re-registering the listener on every render.
  const latest = useRef(actions);
  latest.current = actions;

  useEffect(() => {
    const fn = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      const a = latest.current;
      const k = e.key.toLowerCase();
      if (k === 's') {
        e.preventDefault();
        a.save();
        return;
      }
      const t = e.target as HTMLElement | null;
      if ((t && isTextField(t)) || !editing) return;
      // Editing shortcuts apply to the canvas only; elsewhere (e.g. text in the
      // history panel) the browser's own copy / select-all must keep working.
      const onCanvas = !t || t === document.body || !!t.closest('.react-flow');
      const textSelected = !(window.getSelection()?.isCollapsed ?? true);
      if (!onCanvas && k !== 'z' && k !== 'y') return;
      if ((k === 'c' || k === 'x') && (!a.hasSelection() || textSelected)) return;
      const action: Record<string, () => void> = {
        z: e.shiftKey ? a.redo : a.undo,
        y: a.redo,
        c: () => void a.copy(),
        x: () => {
          if (a.copy()) a.remove();
        },
        v: a.paste,
        d: a.duplicate,
        a: a.selectAll,
      };
      const run = action[k];
      if (!run) return;
      e.preventDefault();
      run();
    };
    window.addEventListener('keydown', fn);
    return () => window.removeEventListener('keydown', fn);
  }, [editing]);
}
