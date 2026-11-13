/** Keyboard shortcuts. Codes are KeyboardEvent.code values (`KeyB`, `Digit1`, `Space`, `Escape`). */
export interface HotkeyOptions {
  ctrl?: boolean;
  shift?: boolean;
  description?: string;
}

interface Binding {
  code: string;
  ctrl: boolean;
  shift: boolean;
  fn: () => void;
  description: string;
}

/** Keys reserved by core/ for the camera and the clock; slices must not bind them. */
export const RESERVED_KEYS = ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyQ', 'KeyE', 'Space', 'Escape', 'Digit1', 'Digit2', 'Digit3', 'Digit4', 'Equal', 'Minus'];

export class Hotkeys {
  private bindings: Binding[] = [];
  /** Codes currently held down (for continuous camera panning). */
  readonly held = new Set<string>();

  bind(code: string, fn: () => void, opts: HotkeyOptions = {}): void {
    const ctrl = opts.ctrl ?? false;
    const shift = opts.shift ?? false;
    const clash = this.bindings.find((b) => b.code === code && b.ctrl === ctrl && b.shift === shift);
    if (clash) {
      console.warn(`Hotkey ${code} is already bound (${clash.description}); ignoring "${opts.description ?? ''}"`);
      return;
    }
    this.bindings.push({ code, ctrl, shift, fn, description: opts.description ?? '' });
  }

  list(): ReadonlyArray<{ code: string; ctrl: boolean; shift: boolean; description: string }> {
    return this.bindings;
  }

  attach(target: Window): void {
    const typing = (ev: KeyboardEvent): boolean => {
      const t = ev.target as HTMLElement | null;
      return !!t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable);
    };
    target.addEventListener('keydown', (ev) => {
      if (typing(ev)) return;
      this.held.add(ev.code);
      if (ev.repeat && ev.code !== 'Equal' && ev.code !== 'Minus') return;
      const ctrl = ev.ctrlKey || ev.metaKey;
      for (const b of this.bindings) {
        if (b.code === ev.code && b.ctrl === ctrl && b.shift === ev.shiftKey) {
          ev.preventDefault();
          b.fn();
          return;
        }
      }
    });
    target.addEventListener('keyup', (ev) => this.held.delete(ev.code));
    target.addEventListener('blur', () => this.held.clear());
  }
}
