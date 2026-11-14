/**
 * Client part of the multiplayer slice (docs/MULTIPLAYER_PLAN.md steps 2.4, 2.8, 3.2, 5.x):
 * the Multiplayer menu (host this city, invite link, leave), the Players window (colours, roles,
 * room options), chat, the connection badge, other players' cursors and the resync toast.
 *
 * The networking itself lives in `core/net`; this slice only shows it.
 */
import type { ClientCore } from '@core/client';
import { HostSession, LoopbackSession, RelaySession, type MultiplayerSession, type Role, type RoomOptions, type RosterEntry, type SessionEvent } from '@core/net';
import { h } from '@core/ui';
import { availableTransports, inviteUrl, startHosting, storedName, storeName, TRANSPORT_LABELS, type Invite, type TransportKind } from './connect';
import { CursorLayer } from './ui/cursors';
import { MULTIPLAYER_CSS } from './ui/styles';

/** Test and tool handle: `window.__iso.multiplayer`. */
export interface MultiplayerControl {
  readonly session: MultiplayerSession | null;
  /** Hosts the current city; resolves with the invite link. */
  host(opts?: { name?: string; transport?: TransportKind }): Promise<string>;
  inviteLink(): string | null;
  /** Messages seen in the chat panel (tests). */
  readonly chatLog: Array<{ player: number; text: string }>;
}

const CURSOR_HZ = 10;

/** What the Players window needs to change roles and room options (the host, or a relay room's host player). */
interface RoomControl {
  readonly options: RoomOptions;
  setRole(player: number, role: Exclude<Role, 'host'>): void;
  setOptions(options: Partial<RoomOptions>): void;
}

function roomControl(s: MultiplayerSession): RoomControl | null {
  if (s instanceof HostSession) return s;
  if (s instanceof RelaySession && s.role === 'host') return s;
  return null;
}

export function registerClient(client: ClientCore): MultiplayerControl {
  const { ui } = client;
  ui.addStyles('multiplayer', MULTIPLAYER_CSS);
  let session: MultiplayerSession | null = null;
  let invite: Invite | null = null;
  let off: (() => void) | null = null;
  const chatLog: Array<{ player: number; text: string; at: number }> = [];
  const chatListeners: Array<() => void> = [];
  const rosterListeners: Array<() => void> = [];
  const cursors = new CursorLayer(client);

  // ------------------------------------------------------------ status badge
  const badge = h('div', { class: 'mp-badge', title: 'Multiplayer: click for the players' });
  badge.addEventListener('click', () => ui.windows.toggle('multiplayer.players'));
  ui.status.addSlot('multiplayer', 5, badge);
  const refreshBadge = (): void => {
    if (!session) {
      badge.textContent = '';
      badge.style.display = 'none';
      return;
    }
    badge.style.display = '';
    const online = session.roster.filter((r) => r.online).length;
    const state: Record<string, string> = { hosting: 'Hosting', joined: 'Connected', connecting: 'Connecting…', lost: 'Disconnected', refused: 'Refused', solo: '' };
    badge.textContent = `${state[session.status] ?? session.status} · ${online} player${online === 1 ? '' : 's'} · ${session.transportKind}`;
    badge.className = `mp-badge mp-${session.status}`;
  };
  refreshBadge();

  const nameOf = (id: number): string => session?.roster.find((r) => r.id === id)?.name ?? `Player ${id + 1}`;
  const colorOf = (id: number): string => session?.roster.find((r) => r.id === id)?.color ?? '#999';

  // ------------------------------------------------------------ session wiring
  const onEvent = (e: SessionEvent): void => {
    switch (e.type) {
      case 'status':
        refreshBadge();
        if (e.status === 'joined') ui.toast('Joined the game', 'good');
        if (e.status === 'refused') void ui.dialogs.alert('Could not join', e.detail ?? 'The host refused the connection.');
        if (e.status === 'lost') ui.toast(e.detail ?? 'Connection lost', 'alert', 6000);
        break;
      case 'roster':
        refreshBadge();
        cursors.setRoster(e.roster);
        for (const fn of rosterListeners) fn();
        break;
      case 'chat':
        chatLog.push({ player: e.player, text: e.text, at: e.at });
        if (chatLog.length > 200) chatLog.shift();
        for (const fn of chatListeners) fn();
        if (!ui.windows.isOpen('multiplayer.chat')) ui.toast(`${nameOf(e.player)}: ${e.text}`, 'info', 4000);
        break;
      case 'cursor':
        cursors.move(e.player, e.tile, e.tool);
        break;
      case 'resynced':
        ui.toast(e.reason === 'load' ? 'The host loaded a city' : 'Resynced with the host', 'info');
        break;
      case 'desync':
        break;
      case 'notice':
        ui.toast(e.text, e.kind);
        break;
    }
  };

  const use = (s: MultiplayerSession): void => {
    off?.();
    session = s;
    off = s.on(onEvent);
    cursors.setRoster(s.roster);
    refreshBadge();
    for (const fn of rosterListeners) fn();
  };

  // Guests arrive with their session already in place (app/main.ts builds it from the invite).
  if (isMultiplayer(client.sim.session)) use(client.sim.session);

  // Cursors: the tile under the mouse and the tool in hand, 10 times a second, outside the simulation.
  let lastCursor = '';
  setInterval(() => {
    if (!session || (session.status !== 'hosting' && session.status !== 'joined')) return;
    const tile = ui.hoverTile ?? -1;
    const tool = ui.tools.active?.id ?? null;
    const key = `${tile}:${tool}`;
    if (key === lastCursor) return;
    lastCursor = key;
    session.cursor(tile, tool);
  }, 1000 / CURSOR_HZ);

  // ------------------------------------------------------------ hosting
  const host = async (opts: { name?: string; transport?: TransportKind } = {}): Promise<string> => {
    if (session) throw new Error('Already in a multiplayer game');
    const solo = client.sim.session;
    if (!(solo instanceof LoopbackSession)) throw new Error('This game cannot be hosted');
    const name = opts.name ?? storedName();
    storeName(name);
    const started = await startHosting(solo, name, opts.transport ?? 'p2p');
    client.sim.useSession(started.session, { hashes: true });
    started.session.start();
    invite = started.invite;
    use(started.session);
    // Over the relay the room exists once the server has welcomed us: only then share the link.
    if (started.session instanceof RelaySession) await joined(started.session);
    return inviteUrl(started.invite);
  };

  const showInvite = (): void => {
    if (!invite) return;
    const link = inviteUrl(invite);
    const input = h('input', { class: 'iso-input mp-link', value: link, readonly: true }) as HTMLInputElement;
    const copied = h('span', { class: 'iso-muted' }, '');
    const copy = (): void => {
      input.select();
      void navigator.clipboard
        ?.writeText(link)
        .then(() => (copied.textContent = 'Copied'))
        .catch(() => (copied.textContent = 'Select the link and copy it'));
    };
    ui.dialogs.modal({
      title: 'Invite friends',
      width: 520,
      body: [
        h('p', null, 'Send this link to your friends. Whoever opens it joins this city and builds with you.'),
        input,
        h('div', { class: 'iso-row' }, h('button', { class: 'iso-btn primary', onclick: copy, dataset: { mp: 'copy' } }, 'Copy invite link'), copied),
        h('p', { class: 'iso-muted' }, 'The password is in the part after #, which is never sent to any server.'),
      ],
      buttons: [{ label: 'Close', primary: true }],
    });
  };

  const hostDialog = (): void => {
    const nameInput = h('input', { class: 'iso-input', value: storedName(), maxlength: 24 }) as HTMLInputElement;
    const kinds = availableTransports();
    const kind = h('select', { class: 'iso-select' }, ...kinds.map((k) => h('option', { value: k }, TRANSPORT_LABELS[k]))) as HTMLSelectElement;
    ui.dialogs.modal({
      title: 'Play with friends',
      width: 460,
      body: [
        h('p', null, 'Host this city: friends who open your invite link build it together with you, in real time.'),
        h('label', { class: 'iso-row' }, 'Your name ', nameInput),
        h('label', { class: 'iso-row' }, 'Connection ', kind),
      ],
      buttons: [
        { label: 'Cancel' },
        {
          label: 'Host this city',
          primary: true,
          action: () => {
            void host({ name: nameInput.value.trim() || storedName(), transport: kind.value as TransportKind })
              .then(() => showInvite())
              .catch((err: unknown) => ui.toast(`Could not start: ${err instanceof Error ? err.message : String(err)}`, 'alert'));
          },
        },
      ],
    });
  };

  const leave = (): void => {
    if (!session) return;
    if (session instanceof HostSession) {
      const hosted = session;
      void ui.dialogs.confirm('Stop hosting', 'Your friends will be disconnected. You keep playing this city on your own.', 'Stop hosting', true).then((yes) => {
        if (!yes || session !== hosted) return;
        hosted.leave();
        // The city carries on in single player: the sequencer goes back to a loopback session.
        const solo = new LoopbackSession(undefined, hosted.sequencer);
        client.sim.useSession(solo, { hashes: false });
        solo.start();
        off?.();
        off = null;
        session = null;
        invite = null;
        cursors.setRoster([]);
        refreshBadge();
        for (const fn of rosterListeners) fn();
        ui.toast('You are playing on your own again', 'info');
      });
      return;
    }
    void ui.dialogs
      .confirm(
        'Leave the game',
        session.transportKind === 'relay'
          ? 'Leave this shared city? It stays on the relay server: open the invite link again to come back.'
          : 'Leave this shared city? Use File ▸ Save first to keep a copy of it.',
        'Leave',
        true,
      )
      .then((yes) => {
        if (!yes || !session) return;
        session.leave();
        location.href = location.pathname;
      });
  };

  // ------------------------------------------------------------ menu
  ui.menu.addMenu('multiplayer', 'Multiplayer', 45);
  ui.menu.add('multiplayer', { id: 'host', label: 'Play with friends…', order: 0, enabled: () => session === null, action: hostDialog });
  ui.menu.add('multiplayer', { id: 'invite', label: 'Invite link…', order: 10, enabled: () => invite !== null, action: showInvite });
  ui.menu.add('multiplayer', { id: 'players', label: 'Players', order: 20, enabled: () => session !== null, action: () => ui.windows.toggle('multiplayer.players') });
  ui.menu.add('multiplayer', { id: 'chat', label: 'Chat', order: 30, hint: 'Enter', enabled: () => session !== null, action: () => ui.windows.open('multiplayer.chat') });
  ui.menu.add('multiplayer', { id: 'leave', label: 'Leave game', order: 40, separator: true, enabled: () => session !== null, action: leave });

  // ------------------------------------------------------------ players window
  const roleLabel: Record<Role, string> = { host: 'Host', builder: 'Builder', viewer: 'Viewer' };
  ui.windows.register({
    id: 'multiplayer.players',
    title: 'Players',
    width: 340,
    menu: false,
    render: (body) => {
      const draw = (): void => {
        body.textContent = '';
        if (!session) {
          body.append(h('p', { class: 'iso-muted' }, 'Not in a multiplayer game. Multiplayer ▸ Play with friends… hosts this city.'));
          return;
        }
        const s = session;
        const control = roomControl(s);
        const list = h('div', { class: 'mp-players' });
        for (const r of s.roster) list.append(playerRow(r, control));
        body.append(list);
        if (control) body.append(optionsPanel(control));
        else {
          const o = s.options;
          body.append(
            h(
              'p',
              { class: 'iso-muted' },
              `Speed: ${o.speed === 'host' ? 'the host decides' : o.speed === 'anyone' ? 'anyone can change it' : 'majority vote'}. ` +
                `Bonds and ordinances: ${o.finance === 'host' ? 'host only' : 'every builder'}. Disasters by hand: ${o.disasters ? 'allowed' : 'host only'}.`,
            ),
          );
        }
      };
      const playerRow = (r: RosterEntry, hs: RoomControl | null): HTMLElement => {
        const role: HTMLElement =
          hs && r.role !== 'host'
            ? (h(
                'select',
                {
                  class: 'iso-select',
                  dataset: { mpRole: String(r.id) },
                  onchange: (ev: Event) => hs.setRole(r.id, (ev.target as HTMLSelectElement).value as 'builder' | 'viewer'),
                },
                h('option', { value: 'builder', selected: r.role === 'builder' }, 'Builder'),
                h('option', { value: 'viewer', selected: r.role === 'viewer' }, 'Viewer'),
              ) as HTMLElement)
            : h('span', { class: 'iso-muted' }, roleLabel[r.role]);
        return h(
          'div',
          { class: `mp-player${r.online ? '' : ' mp-offline'}`, dataset: { player: String(r.id) } },
          h('span', { class: 'mp-dot', style: `background:${r.color}` }),
          h('span', { class: 'mp-name' }, r.name + (r.id === session?.player ? ' (you)' : '')),
          r.online ? role : h('span', { class: 'iso-muted' }, 'away'),
        );
      };
      const optionsPanel = (hs: RoomControl): HTMLElement => {
        const o = hs.options;
        const sel = (key: string, value: string, options: Array<[string, string]>, set: (v: string) => void): HTMLElement =>
          h('select', { class: 'iso-select', dataset: { mpOption: key }, onchange: (ev: Event) => set((ev.target as HTMLSelectElement).value) }, ...options.map(([v, l]) => h('option', { value: v, selected: v === value }, l)));
        return h(
          'div',
          { class: 'mp-options' },
          h('div', { class: 'iso-h' }, 'Room'),
          h('label', { class: 'iso-row' }, 'Speed ', sel('speed', o.speed, [['host', 'Host decides'], ['anyone', 'Anyone'], ['vote', 'Majority vote']], (v) => hs.setOptions({ speed: v as 'host' | 'anyone' | 'vote' }))),
          h('label', { class: 'iso-row' }, 'Bonds, ordinances ', sel('finance', o.finance, [['host', 'Host only'], ['builders', 'Every builder']], (v) => hs.setOptions({ finance: v as 'host' | 'builders' }))),
          h(
            'label',
            { class: 'iso-row' },
            h('input', { type: 'checkbox', checked: o.disasters, dataset: { mpOption: 'disasters' }, onchange: (ev: Event) => hs.setOptions({ disasters: (ev.target as HTMLInputElement).checked }) }),
            ' Guests may start disasters',
          ),
        );
      };
      draw();
      rosterListeners.push(draw);
      return () => {
        const k = rosterListeners.indexOf(draw);
        if (k >= 0) rosterListeners.splice(k, 1);
      };
    },
  });

  // ------------------------------------------------------------ chat window
  ui.windows.register({
    id: 'multiplayer.chat',
    title: 'Chat',
    width: 320,
    height: 320,
    menu: false,
    render: (body) => {
      const log = h('div', { class: 'mp-chat-log' });
      const input = h('input', { class: 'iso-input mp-chat-input', placeholder: 'Say something…', maxlength: 240 }) as HTMLInputElement;
      const draw = (): void => {
        log.textContent = '';
        for (const m of chatLog.slice(-60)) {
          log.append(h('div', { class: 'mp-chat-line' }, h('b', { style: `color:${colorOf(m.player)}` }, nameOf(m.player)), ' ', m.text));
        }
        log.scrollTop = log.scrollHeight;
      };
      input.addEventListener('keydown', (ev) => {
        ev.stopPropagation();
        if (ev.key === 'Enter' && input.value.trim() && session) {
          session.chat(input.value.trim());
          input.value = '';
        }
      });
      body.append(log, input);
      draw();
      chatListeners.push(draw);
      setTimeout(() => input.focus(), 0);
      return () => {
        const k = chatListeners.indexOf(draw);
        if (k >= 0) chatListeners.splice(k, 1);
      };
    },
  });
  ui.hotkeys.bind('Enter', () => {
    if (session) ui.windows.open('multiplayer.chat');
  }, { description: 'Chat (multiplayer)' });

  return {
    get session() {
      return session;
    },
    host,
    inviteLink: () => (invite ? inviteUrl(invite) : null),
    chatLog,
  };
}

/** Resolves when a session has joined its room; rejects when it is refused or lost first. */
function joined(s: MultiplayerSession, ms = 20000): Promise<void> {
  return new Promise((resolve, reject) => {
    if (s.status === 'joined') return resolve();
    const timer = setTimeout(() => done(new Error('The relay server did not answer')), ms);
    const off = s.on((e) => {
      if (e.type !== 'status') return;
      if (e.status === 'joined') done(null);
      else if (e.status === 'refused' || e.status === 'lost') done(new Error(e.detail ?? 'The relay server refused the room'));
    });
    const done = (err: Error | null): void => {
      clearTimeout(timer);
      off();
      if (err) reject(err);
      else resolve();
    };
  });
}

function isMultiplayer(s: unknown): s is MultiplayerSession {
  return typeof s === 'object' && s !== null && 'roster' in s && 'on' in s;
}
