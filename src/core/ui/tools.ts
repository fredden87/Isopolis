/** The active map tool and its pointer handlers. */
import type { PickResult } from '../render/picking';

export interface PointerInfo {
  /** Tile under the cursor, or null when off the map. */
  tile: PickResult | null;
  shift: boolean;
  ctrl: boolean;
  alt: boolean;
  clientX: number;
  clientY: number;
}

export interface Tool {
  /** Matches the toolbar ToolDef id so the button highlights. */
  id: string;
  /** CSS cursor while the tool is active (default `crosshair`). */
  cursor?: string;
  onEnter?(): void;
  onExit?(): void;
  /** Pointer moved with no button held. */
  onHover?(p: PointerInfo): void;
  /** Left button pressed. */
  onDown?(p: PointerInfo): void;
  /** Pointer moved with the left button held. */
  onDrag?(p: PointerInfo): void;
  /** Left button released. */
  onUp?(p: PointerInfo): void;
  /** Esc or right click while dragging: abort the current drag (the tool stays active). */
  onCancel?(): void;
  /** Called every frame while the left button is held (for brush tools). */
  onHold?(p: PointerInfo, dt: number): void;
}

export class ToolManager {
  active: Tool | null = null;
  private listeners: Array<(tool: Tool | null) => void> = [];
  private label: HTMLElement | null = null;
  private labelHost: HTMLElement | null = null;

  /** Activates a tool (null returns to plain navigation). */
  set(tool: Tool | null): void {
    if (this.active === tool) return;
    this.active?.onCancel?.();
    this.active?.onExit?.();
    this.active = tool;
    this.setLabel(null);
    tool?.onEnter?.();
    for (const fn of this.listeners) fn(tool);
  }

  /** Aborts the current drag; a second call (nothing to abort) is handled by the input layer. */
  cancel(): void {
    this.active?.onCancel?.();
    this.setLabel(null);
  }

  onChange(fn: (tool: Tool | null) => void): void {
    this.listeners.push(fn);
  }

  attachLabelHost(host: HTMLElement): void {
    this.labelHost = host;
  }

  /** Shows a small label next to the cursor (live cost, error reason). Pass null to hide it. */
  setLabel(text: string | null, ok = true, clientX = 0, clientY = 0): void {
    if (!this.labelHost) return;
    if (text === null) {
      this.label?.remove();
      this.label = null;
      return;
    }
    if (!this.label) {
      this.label = document.createElement('div');
      this.labelHost.append(this.label);
    }
    this.label.className = 'iso-cursor-label' + (ok ? '' : ' bad');
    this.label.textContent = text;
    this.label.style.left = `${clientX + 16}px`;
    this.label.style.top = `${clientY + 14}px`;
  }
}
