/**
 * The Multiplayer UI for the city server (docs/MULTIPLAYER_SERVER_PLAN.md steps 2.7, 4.1, 4.3):
 * the city server dialog (join the default city, or host this city on the server), the invite
 * link, the Players window (colours, roles, options, the queue), chat, the connection badge,
 * other players' cursors and toasts. Everything goes through `ServerSession`; the server enforces
 * every rule, the UI only shows them.
 */
import type { ClientCore } from '@core/client';
import type { CityOptions, CityPlayer, CityRole } from '@core/net/wire';
import type { ServerEvent, ServerSession } from '@core/net/serverSession';
import { CoreCommands } from '@core/sim';
import { h } from '@core/ui';
import { cityInviteUrl, citySession, createCity, fetchCityInfo, MAIN_CITY, storedName, storeName, type CityInfo } from './connect';
import { CursorLayer } from './ui/cursors';
import { registerGhosts } from './ui/ghosts';

/** Test and tool handle: `window.__iso.multiplayer`. */
export interface ServerMultiplayerControl {
  readonly session: ServerSession | null;
  /** Joins a city of the server from this page (the local game is replaced). */
  join(city: string, name?: string): Promise<void>;
  /** Uploads the current city as a new city on the server and joins it as its owner; resolves with the invite link. */
  host(name?: string): Promise<string>;
  inviteLink(): string | null;
  readonly chatLog: Array<{ player: number; text: string }>;
}

const CURSOR_HZ = 10;
const ROLE_LABEL: Record<CityRole, string> = { owner: 'Owner', builder: 'Builder', viewer: 'Viewer' };

/** The city server UI as client.ts uses it (it owns the shared Players and Chat windows). */
export interface ServerMultiplayerUi {
  readonly control: ServerMultiplayerControl;
  /** True while this page plays on the city server. */
  active(): boolean;
  renderPlayers(body: HTMLElement): () => void;
  renderChat(body: HTMLElement): () => void;
}

export function registerServerMultiplayer(client: ClientCore, initial: ServerSession | null): ServerMultiplayerUi {
  const { ui } = client;
  let session: ServerSession | null = null;
  let off: (() => void) | null = null;
  const chatLog: Array<{ player: number; text: string; at: number }> = [];
  const chatListeners: Array<() => void> = [];
  const rosterListeners: Array<() => void> = [];
  const cursors = new CursorLayer(client);
  /** Players whose chat lines this player does not want to see (`/mute name`). */
  const muted = new Set<string>();
  registerGhosts(client, () => session);

  // ------------------------------------------------------------ badge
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
    const online = session.roster.filter((r) => r.online && !r.queued).length;
    const label: Record<string, string> = { joined: 'City server', connecting: 'Connecting…', lost: 'Reconnecting…', refused: 'Refused', closed: 'Disconnected' };
    const queued = session.queuePlace > 0 ? ` · waiting (#${session.queuePlace})` : '';
    badge.textContent = `${label[session.status] ?? session.status} · ${online} player${online === 1 ? '' : 's'}${queued} · ${session.transportKind}`;
    badge.className = `mp-badge mp-${session.status === 'joined' ? 'joined' : session.status}`;
    badge.dataset['transport'] = session.transportKind;
  };

  const nameOf = (id: number): string => session?.roster.find((r) => r.id === id)?.name ?? `Player ${id + 1}`;
  const colorOf = (id: number): string => session?.roster.find((r) => r.id === id)?.color ?? '#999';

  // ------------------------------------------------------------ session
  const onEvent = (e: ServerEvent): void => {
    switch (e.type) {
      case 'status':
        refreshBadge();
        if (e.status === 'joined' && e.detail === 'reconnected') ui.toast('Reconnected to the city server', 'good');
        if (e.status === 'lost') ui.toast(e.detail ?? 'Connection lost', 'alert', 6000);
        if (e.status === 'refused') void ui.dialogs.alert('Could not join', e.detail ?? 'The city server refused the connection.');
        if (e.status === 'closed' && e.detail && e.detail !== 'Left the city') ui.toast(e.detail, 'alert', 8000);
        break;
      case 'welcome':
        refreshBadge();
        for (const fn of rosterListeners) fn();
        break;
      case 'roster':
        refreshBadge();
        cursors.setRoster(e.roster);
        for (const fn of rosterListeners) fn();
        break;
      case 'chat': {
        if (muted.has(nameOf(e.player).toLowerCase())) break;
        chatLog.push({ player: e.player, text: e.text, at: e.at });
        if (chatLog.length > 200) chatLog.shift();
        for (const fn of chatListeners) fn();
        if (!ui.windows.isOpen('multiplayer.chat') && e.player !== session?.player) ui.toast(`${nameOf(e.player)}: ${e.text}`, 'info', 4000);
        break;
      }
      case 'cursor':
        cursors.move(e.player, e.tile, e.tool);
        break;
      case 'notice':
        ui.toast(e.text, e.kind);
        break;
    }
  };

  // The server sends overlay layers only to pages that show them (step 4.4).
  const shownLayers = (): string[] => [...(client.render.overlays.active?.deps ?? [])];
  client.render.overlays.onChange(() => session?.setView(shownLayers()));

  const use = (s: ServerSession): void => {
    off?.();
    session = s;
    off = s.on(onEvent);
    s.setView(shownLayers());
    cursors.setRoster(s.roster);
    refreshBadge();
    for (const fn of rosterListeners) fn();
  };
  if (initial) use(initial);

  // A closed or reloaded tab lets go of its connection at once; its place is held for a RESUME.
  window.addEventListener('pagehide', () => session?.suspend());
  // Back from the browser's page cache: the connection is gone, open the city again.
  window.addEventListener('pageshow', (ev) => {
    if (ev.persisted && session) location.reload();
  });

  // Cursors: the tile under the mouse and the tool in hand, 10 times a second.
  let lastCursor = '';
  setInterval(() => {
    if (!session || session.status !== 'joined') return;
    const tile = ui.hoverTile ?? -1;
    const tool = ui.tools.active?.id ?? null;
    const key = `${tile}:${tool}`;
    if (key === lastCursor) return;
    lastCursor = key;
    session.cursor(tile, tool);
  }, 1000 / CURSOR_HZ);

  // ------------------------------------------------------------ joining
  const join = async (city: string, name = storedName()): Promise<void> => {
    if (session) throw new Error('Already in a city on the city server');
    storeName(name);
    const s = citySession(city, name);
    await s.connect();
    s.start();
    // The local game stops; the server's snapshot replaces the world.
    client.sim.useConnection(s.connection, s);
    use(s);
    history.replaceState(null, '', cityInviteUrl(city));
  };

  const host = async (name = storedName()): Promise<string> => {
    if (session) throw new Error('Already in a city on the city server');
    const save = await client.sim.exec(CoreCommands.Save, undefined);
    if (!save.ok) throw new Error(save.error);
    const id = await createCity(save.data);
    await join(id, name);
    return cityInviteUrl(id);
  };

  const showInvite = (): void => {
    if (!session) return;
    const link = cityInviteUrl(session.city);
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
        h('p', null, 'Send this link to your friends. Whoever opens it joins this city on the city server and builds with you.'),
        input,
        h('div', { class: 'iso-row' }, h('button', { class: 'iso-btn primary', onclick: copy, dataset: { mp: 'copy' } }, 'Copy invite link'), copied),
        h('p', { class: 'iso-muted' }, 'The city lives on the server: it keeps its state when everyone has left, and comes back after a restart.'),
      ],
      buttons: [{ label: 'Close', primary: true }],
    });
  };

  const describe = (c: CityInfo | null): string => {
    if (!c) return 'The default city has not been opened yet.';
    if (c.status !== 'running') return `${c.name || 'The city'} is asleep: it wakes up when you join.`;
    const q = c.queue > 0 ? `, ${c.queue} waiting` : '';
    return `${c.name || 'The city'} (${c.year ?? ''}): ${c.players} of ${c.slots} players${q}.`;
  };

  const serverDialog = (): void => {
    const status = h('p', { class: 'iso-muted', dataset: { mpServer: 'status' } }, 'Asking the city server…');
    const nameInput = h('input', { class: 'iso-input', value: storedName(), maxlength: 24 }) as HTMLInputElement;
    const handle = ui.dialogs.modal({
      title: 'City server',
      width: 480,
      body: [
        h('p', null, 'Play together in a city that runs on the server: open the shared city, or put the city you are playing on the server and invite friends to it.'),
        status,
        h('label', { class: 'iso-row' }, 'Your name ', nameInput),
      ],
      buttons: [
        { label: 'Cancel' },
        {
          label: 'Host this city on the server',
          action: () => {
            void host(nameInput.value.trim() || storedName())
              .then(() => showInvite())
              .catch((err: unknown) => ui.toast(`Could not host: ${err instanceof Error ? err.message : String(err)}`, 'alert'));
          },
        },
        {
          label: 'Join the shared city',
          primary: true,
          action: () => {
            void join(MAIN_CITY, nameInput.value.trim() || storedName()).catch((err: unknown) => ui.toast(`Could not join: ${err instanceof Error ? err.message : String(err)}`, 'alert'));
          },
        },
      ],
    });
    void fetchCityInfo(MAIN_CITY).then((info) => {
      if (!info) {
        status.textContent = 'The city server is unreachable. Single player works as always; multiplayer needs the Isopolis server (npm run build && npx vite preview, see docs/SELF_HOSTING.md).';
        status.dataset['mpServer'] = 'unreachable';
        for (const b of handle.element.querySelectorAll('button')) if (b.textContent !== 'Cancel') (b as HTMLButtonElement).disabled = true;
        return;
      }
      status.textContent = describe(info.city);
      status.dataset['mpServer'] = 'reachable';
    });
  };

  const leave = (): void => {
    if (!session) return;
    void ui.dialogs.confirm('Leave the city', 'Leave this city? It stays on the city server: open the invite link again to come back.', 'Leave', true).then((yes) => {
      if (!yes || !session) return;
      session.leave();
      location.href = location.pathname;
    });
  };

  // ------------------------------------------------------------ menu
  ui.menu.add('multiplayer', { id: 'server', label: 'Play with friends…', order: 0, enabled: () => session === null, action: serverDialog });
  ui.menu.add('multiplayer', { id: 'invite', label: 'Invite link…', order: 10, enabled: () => session !== null, action: showInvite });
  ui.menu.add('multiplayer', { id: 'players', label: 'Players', order: 20, enabled: () => session !== null, action: () => ui.windows.toggle('multiplayer.players') });
  ui.menu.add('multiplayer', { id: 'chat', label: 'Chat', order: 30, hint: 'Enter', enabled: () => session !== null, action: () => ui.windows.open('multiplayer.chat') });
  ui.menu.add('multiplayer', { id: 'leave', label: 'Leave the city', order: 40, separator: true, enabled: () => session !== null, action: leave });

  // ------------------------------------------------------------ players window
  const playersBody = (body: HTMLElement): (() => void) => {
    const draw = (): void => {
      body.textContent = '';
      if (!session) {
        body.append(h('p', { class: 'iso-muted' }, 'Not in a shared city. Multiplayer ▸ Play with friends… opens one on the city server.'));
        return;
      }
      const s = session;
      const owner = s.role === 'owner';
      const list = h('div', { class: 'mp-players' });
      for (const r of s.roster) list.append(playerRow(s, r, owner));
      body.append(list);
      if (s.queue > 0) body.append(h('p', { class: 'iso-muted' }, `${s.queue} waiting for a place.`));
      if (owner) body.append(optionsPanel(s));
      else {
        const o = s.options;
        body.append(
          h(
            'p',
            { class: 'iso-muted' },
            `Speed: ${o.speed === 'owner' ? 'the owner decides' : o.speed === 'anyone' ? 'anyone can change it' : 'majority vote'}. ` +
              `Bonds and ordinances: ${o.finance === 'owner' ? 'owner only' : 'every builder'}. Disasters by hand: ${o.disasters ? 'allowed' : 'owner only'}.`,
          ),
        );
      }
    };
    draw();
    rosterListeners.push(draw);
    return () => {
      const k = rosterListeners.indexOf(draw);
      if (k >= 0) rosterListeners.splice(k, 1);
    };
  };
  const playerRow = (s: ServerSession, r: CityPlayer, owner: boolean): HTMLElement => {
    const role: HTMLElement =
      owner && r.role !== 'owner' && !r.queued
        ? (h(
            'select',
            { class: 'iso-select', dataset: { mpRole: String(r.id) }, onchange: (ev: Event) => s.setRole(r.id, (ev.target as HTMLSelectElement).value as 'builder' | 'viewer') },
            h('option', { value: 'builder', selected: r.role === 'builder' }, 'Builder'),
            h('option', { value: 'viewer', selected: r.role === 'viewer' }, 'Viewer'),
          ) as HTMLElement)
        : h('span', { class: 'iso-muted' }, r.queued ? 'Waiting' : ROLE_LABEL[r.role]);
    return h(
      'div',
      { class: `mp-player${r.online ? '' : ' mp-offline'}`, dataset: { player: String(r.id) } },
      h('span', { class: 'mp-dot', style: `background:${r.color}` }),
      h('span', { class: 'mp-name' }, r.name + (r.id === s.player ? ' (you)' : '')),
      r.online ? role : h('span', { class: 'iso-muted' }, 'away'),
    );
  };
  const optionsPanel = (s: ServerSession): HTMLElement => {
    const o = s.options;
    const sel = (key: keyof CityOptions, value: string, options: Array<[string, string]>): HTMLElement =>
      h(
        'select',
        { class: 'iso-select', dataset: { mpOption: key }, onchange: (ev: Event) => s.setOptions({ [key]: (ev.target as HTMLSelectElement).value } as Partial<CityOptions>) },
        ...options.map(([v, l]) => h('option', { value: v, selected: v === value }, l)),
      );
    return h(
      'div',
      { class: 'mp-options' },
      h('div', { class: 'iso-h' }, 'City'),
      h('label', { class: 'iso-row' }, 'Speed ', sel('speed', o.speed, [['owner', 'Owner decides'], ['anyone', 'Anyone'], ['vote', 'Majority vote']])),
      h('label', { class: 'iso-row' }, 'Bonds, ordinances ', sel('finance', o.finance, [['owner', 'Owner only'], ['builders', 'Every builder']])),
      h(
        'label',
        { class: 'iso-row' },
        h('input', { type: 'checkbox', checked: o.disasters, dataset: { mpOption: 'disasters' }, onchange: (ev: Event) => s.setOptions({ disasters: (ev.target as HTMLInputElement).checked }) }),
        ' Builders may start disasters',
      ),
    );
  };

  // ------------------------------------------------------------ chat
  const chatBody = (body: HTMLElement): (() => void) => {
    const log = h('div', { class: 'mp-chat-log' });
    const input = h('input', { class: 'iso-input mp-chat-input', placeholder: 'Say something… (/mute name)', maxlength: 240 }) as HTMLInputElement;
    const draw = (): void => {
      log.textContent = '';
      for (const m of chatLog.slice(-60)) log.append(h('div', { class: 'mp-chat-line' }, h('b', { style: `color:${colorOf(m.player)}` }, nameOf(m.player)), ' ', m.text));
      log.scrollTop = log.scrollHeight;
    };
    input.addEventListener('keydown', (ev) => {
      ev.stopPropagation();
      if (ev.key !== 'Enter' || !session) return;
      const text = input.value.trim();
      input.value = '';
      if (!text) return;
      const mute = /^\/(un)?mute\s+(.+)$/i.exec(text);
      if (mute) {
        const who = mute[2]!.trim().toLowerCase();
        if (mute[1]) muted.delete(who);
        else muted.add(who);
        ui.toast(mute[1] ? `You see ${mute[2]!.trim()}'s messages again` : `You no longer see ${mute[2]!.trim()}'s messages`, 'info');
        return;
      }
      session.chat(text);
    });
    body.append(log, input);
    draw();
    chatListeners.push(draw);
    setTimeout(() => input.focus(), 0);
    return () => {
      const k = chatListeners.indexOf(draw);
      if (k >= 0) chatListeners.splice(k, 1);
    };
  };

  const control: ServerMultiplayerControl = {
    get session() {
      return session;
    },
    join,
    host,
    inviteLink: () => (session ? cityInviteUrl(session.city) : null),
    chatLog,
  };
  return { control, active: () => session !== null, renderPlayers: playersBody, renderChat: chatBody };
}
