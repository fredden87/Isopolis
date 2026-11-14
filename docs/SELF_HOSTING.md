# Self-hosting the multiplayer relay

Isopolis multiplayer works peer-to-peer by default: the host's browser orders everyone's commands,
and the shared city lives on the host's machine. The **relay** (phase 4 of
`docs/MULTIPLAYER_PLAN.md`) is an optional small Node.js server you run yourself, on a home server,
a VPS or a Raspberry Pi. With it:

- the city stays online when the host closes the tab: friends keep playing, and anyone with the
  invite link can come back later, even when nobody else is online and after the relay restarted;
- nobody needs a WebRTC connection to anybody else (no NAT or TURN trouble): every player talks to
  the relay over one WebSocket.

The relay runs the **sequencer only**: it stamps commands with the tick they run on and forwards
them, stores the latest snapshot plus the commands since, and checks the players' state hashes. It
never runs the simulation, so it needs almost no CPU. While nobody plays it runs no timers.

## Running it with Node

Node.js 22 or later.

```sh
cd server
npm ci
npm run build          # bundles src/main.ts (and the game's sequencer) into dist/server.js
npm start              # = node dist/server.js
```

For a machine that only runs the relay, copy `server/package.json`, `server/package-lock.json`
and `server/dist/` there and run `npm ci --omit=dev` (the only runtime dependency is `ws`).

`GET /health` answers `Isopolis relay: ok`, for monitoring.

## Settings

| Variable | Default | Meaning |
|---|---|---|
| `PORT` | `8787` | TCP port to listen on |
| `HOST` | `0.0.0.0` | Address to listen on (`127.0.0.1` behind a reverse proxy on the same machine) |
| `DATA_DIR` | `./data` | Where rooms are stored, one JSON file each in `DATA_DIR/rooms/` |
| `MAX_ROOMS` | `200` | Most rooms stored at once; creating another is refused |
| `MAX_MESSAGE_BYTES` | `8388608` (8 MB) | Largest message accepted. A snapshot of a 256×256 city is about 0.3 MB |

Fixed limits: 8 players per room, 300 messages per second per connection on average (bursts of
600), a WebSocket ping every 30 s. A connection that floods, sends a message that is too large or
does not answer the challenge correctly is closed. Rooms without activity for 30 days are deleted
when the relay starts.

## Docker

The image bundles the game's sequencer, so build it from the repository root:

```sh
docker build -f server/Dockerfile -t isopolis-relay .
docker run -d --name isopolis-relay --restart unless-stopped \
  -p 127.0.0.1:8787:8787 -v isopolis-data:/data isopolis-relay
```

Rooms are in the `isopolis-data` volume (`DATA_DIR=/data` in the image).

## systemd

`server/isopolis-relay.service` is an example unit. Install the relay in `/opt/isopolis-relay`
(`dist/`, `package.json`, `package-lock.json`, then `npm ci --omit=dev`), create a system user
`isopolis`, and:

```sh
sudo cp server/isopolis-relay.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now isopolis-relay
journalctl -u isopolis-relay -f
```

The unit keeps rooms in `/var/lib/isopolis-relay` (`StateDirectory`). On `SIGTERM` (a stop or
restart) the relay writes every room before it exits.

## TLS behind a reverse proxy

A game served over `https` may only open `wss://` sockets, and the relay's room access uses
WebCrypto, which browsers offer only on secure pages (`https`, or `localhost`). So put the relay
behind a reverse proxy that terminates TLS. With [Caddy](https://caddyserver.com), which gets
certificates by itself, a `Caddyfile` is:

```
relay.example.org {
	reverse_proxy 127.0.0.1:8787
}
```

Caddy passes WebSocket upgrades through without further settings. Other proxies (nginx, Traefik)
work as well; with nginx, forward the `Upgrade` and `Connection` headers and raise
`proxy_read_timeout` above the 30 s ping interval.

## Building the game for your relay

The relay is chosen when the game is built:

```sh
VITE_RELAY_URL=wss://relay.example.org npm run build
```

and `dist/` is served as usual (any static host). With `VITE_RELAY_URL` set, **Multiplayer ▸ Play
with friends…** offers "Relay server" next to peer-to-peer (still the default). Invite links of a
relay room carry `&transport=relay`. A build without the variable has no relay option at all.

For a quick local try: `npm --prefix server run build && PORT=8787 npm --prefix server start`, then
`VITE_RELAY_URL=ws://127.0.0.1:8787 npm run build && npx vite preview`.

## A TURN server for peer-to-peer games

Without the relay, players connect directly over WebRTC. Behind strict firewalls that can fail;
a TURN server (for example a self-hosted coturn) relays the connection then. Add it when building
the game:

```sh
VITE_TURN_URLS="turn:turn.example.org:3478,turns:turn.example.org:5349" \
VITE_TURN_USERNAME=isopolis VITE_TURN_CREDENTIAL=secret npm run build
```

The relay server above is the other way around strict networks: it needs only an outgoing
WebSocket.

## Backups

Everything the relay keeps is in `DATA_DIR/rooms/<roomId>.json`: the latest snapshot of the city,
the commands since, the players' names, colours, roles and rejoin tokens, the room options, the password verifier
and timestamps. Files are written atomically (a temporary file, then a rename), so copying the
folder at any time gives consistent files; a busy room is written at most every 2 seconds. Back the
folder up like any other data (`rsync`, `restic`, a volume snapshot). To restore, stop the relay,
put the files back and start it.

## What the operator can and cannot see

Friends-only trust, as in the plan:

- **Cannot see the password.** It stays in the invite link's `#fragment`, which the browser never
  sends to any server. The browser derives `key = SHA-256(password)` and the verifier
  `keyHash = SHA-256(key)`; the room's creator registers the verifier, and every player proves
  they know it by answering the relay's random challenge with `HMAC-SHA256(keyHash, nonce)`.
- **Can see the city and play in it.** The relay stores the verifier, which is all a player needs
  to answer the challenge, so whoever runs the relay (or reads its data folder) could join any room
  on it. Snapshots, commands, chat, player names and cursor positions pass through the relay and
  the snapshots are stored in plain JSON. Run the relay only for people who trust you, and use it
  only with an operator you trust.
- **Sees connection metadata**: IP addresses (or the proxy's), times, message counts.

The relay checks only that messages are well formed and that the sender's role allows them (the
same rules as a hosting player); there is no anti-cheat.

## How it works (short)

- A room has a random 128-bit id and lives in memory while someone is connected; otherwise it is
  on disk and loaded on demand.
- The first online player is the room's **clock**: it paces the game (the relay has no timers),
  answers snapshot requests from its own simulation (joins, resyncs, and once a game year so the
  stored city stays recent), and sends its month hashes, which every other player is checked
  against. When the clock leaves, the next online player takes over.
- A join while a clock is online gets a fresh snapshot from it; a join with nobody online gets the
  stored snapshot and every command since, which replay to exactly the same city.
- The room's creator is its host (player 0): only the host can start a new game or load a save.
  The relay then stops stamping, the host's browser replaces the city and uploads it, and every
  other player is resynced to it.
