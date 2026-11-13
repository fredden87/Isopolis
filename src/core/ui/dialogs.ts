/** Modal dialogs. */
import { h, type Child } from './dom';

export interface DialogButton {
  label: string;
  primary?: boolean;
  danger?: boolean;
  /** Return false to keep the dialog open. */
  action?: () => boolean | void;
}

export interface DialogOptions {
  title: string;
  body: Child | Child[];
  buttons?: DialogButton[];
  width?: number;
  /** Esc / backdrop click closes it (default true). */
  dismissable?: boolean;
  onClose?: () => void;
}

export interface DialogHandle {
  close(): void;
  readonly element: HTMLElement;
}

export class Dialogs {
  private open: DialogHandle[] = [];

  /** Number of open modal dialogs (input handlers ignore the map while > 0). */
  get count(): number {
    return this.open.length;
  }

  modal(opts: DialogOptions): DialogHandle {
    const body = h('div', { class: 'iso-modal-body' }, ...(Array.isArray(opts.body) ? opts.body : [opts.body]));
    const buttons = h('div', { class: 'iso-modal-buttons' });
    const box = h('div', { class: 'iso-modal', style: opts.width ? `width:${opts.width}px` : '' }, h('div', { class: 'iso-modal-title' }, opts.title), body, buttons);
    const backdrop = h('div', { class: 'iso-modal-backdrop' }, box);
    const dismissable = opts.dismissable ?? true;
    let closed = false;
    const handle: DialogHandle = {
      element: box,
      close: () => {
        if (closed) return;
        closed = true;
        backdrop.remove();
        window.removeEventListener('keydown', onKey, true);
        const k = this.open.indexOf(handle);
        if (k >= 0) this.open.splice(k, 1);
        opts.onClose?.();
      },
    };
    const onKey = (ev: KeyboardEvent): void => {
      if (this.open[this.open.length - 1] !== handle) return;
      if (ev.code === 'Escape' && dismissable) {
        ev.stopPropagation();
        handle.close();
      } else if (ev.code === 'Enter' && (ev.target as HTMLElement | null)?.tagName !== 'TEXTAREA') {
        const primary = (opts.buttons ?? []).find((b) => b.primary);
        if (primary) {
          ev.stopPropagation();
          ev.preventDefault();
          if (primary.action?.() !== false) handle.close();
        }
      }
    };
    for (const b of opts.buttons ?? [{ label: 'Close', primary: true }]) {
      buttons.append(
        h(
          'button',
          {
            class: 'iso-btn' + (b.primary ? ' primary' : '') + (b.danger ? ' danger' : ''),
            onclick: () => {
              if (b.action?.() !== false) handle.close();
            },
          },
          b.label,
        ),
      );
    }
    if (dismissable) {
      backdrop.addEventListener('pointerdown', (ev) => {
        if (ev.target === backdrop) handle.close();
      });
    }
    window.addEventListener('keydown', onKey, true);
    document.body.append(backdrop);
    this.open.push(handle);
    const focus = box.querySelector<HTMLElement>('input, select, button.primary');
    focus?.focus();
    return handle;
  }

  alert(title: string, text: string): Promise<void> {
    return new Promise((resolve) => {
      this.modal({ title, body: h('p', null, text), buttons: [{ label: 'OK', primary: true }], onClose: resolve });
    });
  }

  confirm(title: string, text: string, okLabel = 'OK', danger = false): Promise<boolean> {
    return new Promise((resolve) => {
      let result = false;
      this.modal({
        title,
        body: h('p', null, text),
        buttons: [
          { label: 'Cancel' },
          {
            label: okLabel,
            primary: !danger,
            danger,
            action: () => {
              result = true;
            },
          },
        ],
        onClose: () => resolve(result),
      });
    });
  }

  prompt(title: string, label: string, initial = ''): Promise<string | null> {
    return new Promise((resolve) => {
      let result: string | null = null;
      const input = h('input', { class: 'iso-input grow', value: initial, maxlength: 32 });
      this.modal({
        title,
        body: h('div', { class: 'iso-row' }, h('label', null, label), input),
        buttons: [
          { label: 'Cancel' },
          {
            label: 'OK',
            primary: true,
            action: () => {
              const v = input.value.trim();
              if (!v) return false;
              result = v;
              return true;
            },
          },
        ],
        onClose: () => resolve(result),
      });
      input.select();
    });
  }

  closeAll(): void {
    for (const d of [...this.open]) d.close();
  }
}
