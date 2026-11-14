# Running the Isopolis city server

Multiplayer runs on the **city server** (docs/MULTIPLAYER_SERVER_PLAN.md): the game's own
`vite preview` (or `vite dev`) process. One Node process on one HTTP port serves:

| What | Where |
|---|---|
| the game itself | `/` (the built `dist/`) |
| the server's health and its cities (JSON) | `GET /mp/health`, `GET /mp/health?city=<id>` |
| a new city from a player's save, an owner's load or download | `POST /mp/cities`, `POST /mp/cities/<id>/load`, `GET /mp/cities/<id>/save` |
| the game connection over a WebSocket | `/mp` |
| WebRTC signalling (geckos.io) | `/.wrtc/v2/…` |
| WebRTC data (UDP) | a UDP port of its own, straight to the machine's address (below) |

Each city runs its simulation in a worker thread (`dist-server/simWorker.mjs`) and is saved to
`<data dir>/cities/<id>.json` (the same format as File ▸ Save) plus `<id>.meta.json` (owner,
players, options). Single player needs none of this: the built `dist/` works from any static host,
and its Multiplayer menu then says the city server is unreachable.

## Start it

Node 22.12 or later (24 is used here).

```sh
npm ci
npm run build                        # dist/ (the game) and dist-server/ (the city server)
npx vite preview --host 0.0.0.0      # the game and the server on port 4173
```

`npm run build` must run after every update: the server accepts pages of its own build only (an
older page is told to reload). `npm run dev` runs the server too (it rebuilds `dist-server/` when it
starts; restart it to run changed server code).

The server saves every city once an in-game month (at most once a second of wall time: at Warp a month lasts milliseconds), when a
city has been empty for 5 minutes (its worker then stops; it starts again on the next visit), and
when the process gets SIGTERM or SIGINT (a service stop, Ctrl+C). A city's worker that crashes
restarts from the latest save; one that crashes three times before it ever ran gives up.

## Environment variables

| Variable | Default | Meaning |
|---|---|---|
| `ISOPOLIS_MP_DATA_DIR` | `server/data` | Where cities are saved (`cities/` inside it). |
| `ISOPOLIS_MP_MAX_CITIES` | `12` | Cities whose simulation runs at once (idle cities do not count). |
| `ISOPOLIS_ALLOWED_HOSTS` | (none) | Extra host names pages may use, comma separated, for example the tailnet name `mybox.tail1234.ts.net`. A leading `.` allows a domain and its subdomains; `*` allows any. `localhost` and IP addresses are always allowed. The WebSocket, the signalling and the city uploads refuse any other Host or Origin (DNS rebinding). Vite's own `preview.allowedHosts` also counts. |
| `ISOPOLIS_MP_GECKOS` | on | `0` turns WebRTC off: every player uses the WebSocket. |
| `ISOPOLIS_MP_UDP_PORT_MIN`, `ISOPOLIS_MP_UDP_PORT_MAX` | the OS picks | The UDP port range of WebRTC (both or neither, 1025–65535). Pin one port to open it in a firewall: `ISOPOLIS_MP_UDP_PORT_MIN=5183 ISOPOLIS_MP_UDP_PORT_MAX=5183` (gta2-web uses 5181 on this machine). |
| `ISOPOLIS_MP_UDP_ANNOUNCE` | (none) | Extra IPv4 addresses offered to browsers as `typ host` candidates, comma separated: the machine's Tailscale IP and LAN IP. Needed when the machine has many interfaces (libjuice gathers only about nine) or when the address browsers reach is not one of its own (WSL2, a forwarded port). |
| `ISOPOLIS_MP_UDP_BIND` | all addresses | The address the UDP socket binds to. |
| `ISOPOLIS_MP_ICE_SERVERS` | (none) | JSON list of ICE servers for the server's side of WebRTC, for internet play: `[{"urls":"stun:stun.example.org:3478"},{"urls":"turn:turn.example.org:3478","username":"u","credential":"p"}]`. TURN credentials are folded into the URL (`turn:u:p@host`), because geckos.io passes only URLs on. |

Players can force the WebSocket with `?mptransport=ws` in the page address, and simulate a bad
network with `?mplatency=80&mpjitter=20&mploss=0.1` (milliseconds, and a share of lost datagrams).

## On a tailnet (the usual setup)

`tailscale serve` gives the game an HTTPS address on the tailnet, but it proxies TCP only. The page,
`/mp/health`, the signalling and the WebSocket go through it; WebRTC's UDP goes straight to the
machine's Tailscale address. So:

1. Serve the preview port over HTTPS, for example `tailscale serve --bg --https=8446 http://127.0.0.1:5182`.
2. Start the server on that port with the tailnet name allowed and the UDP port pinned and announced:

   ```sh
   ISOPOLIS_ALLOWED_HOSTS=mybox.tail1234.ts.net \
   ISOPOLIS_MP_UDP_PORT_MIN=5183 ISOPOLIS_MP_UDP_PORT_MAX=5183 \
   ISOPOLIS_MP_UDP_ANNOUNCE=100.x.y.z,192.168.1.20 \
   npx vite preview --host 0.0.0.0 --port 5182
   ```

   With the `/build-deploy` skill these go on the `ENV=` line of its state file, as gta2-web does:
   `ENV=ISOPOLIS_ALLOWED_HOSTS=mybox.tail1234.ts.net ISOPOLIS_MP_UDP_PORT_MIN=5183 ISOPOLIS_MP_UDP_PORT_MAX=5183 ISOPOLIS_MP_UDP_ANNOUNCE=<tailscale ip>,<lan ip>`.
3. Open UDP 5183 in the machine's firewall. **Under WSL2** the Windows side needs it too (in an
   administrator PowerShell; with mirrored networking the Hyper-V firewall applies):

   ```powershell
   New-NetFirewallRule -DisplayName "Isopolis WebRTC UDP 5183" -Direction Inbound -Protocol UDP -LocalPort 5183 -Action Allow
   Set-NetFirewallHyperVVMSetting -Name '{40E0AC32-46A5-438A-A0B2-2B479E8F2E90}' -DefaultInboundAction Allow
   ```

   (The second line allows inbound traffic to WSL2 in general; to allow only this port use
   `New-NetFirewallHyperVRule -Name IsopolisUdp -DisplayName "Isopolis UDP" -Direction Inbound -VMCreatorId '{40E0AC32-46A5-438A-A0B2-2B479E8F2E90}' -Protocol UDP -LocalPorts 5183`.)
   WSL2's default NAT networking cannot forward inbound UDP (`netsh interface portproxy` is TCP
   only): use mirrored networking (`networkingMode=mirrored` under `[wsl2]` in
   `%UserProfile%\.wslconfig`, then `wsl --shutdown`), so the Windows addresses are WSL's own.

If UDP cannot get through, nothing breaks: a page that has no data channel within 7 seconds falls
back to the WebSocket and says so in a toast; the status bar badge shows "WebSocket".

## On a LAN

`npx vite preview --host 0.0.0.0` and open `http://<lan ip>:4173/` on the other machines (IP
addresses are always allowed hosts). WebRTC works on the LAN without settings; pin and open the UDP
port as above if the machine has a firewall.

## Over the internet

Forward the TCP port (or put the HTTPS address behind a reverse proxy that passes WebSocket
upgrades) and the pinned UDP port to the machine, and announce the public IPv4 address in
`ISOPOLIS_MP_UDP_ANNOUNCE` (or give the server a STUN server in `ISOPOLIS_MP_ICE_SERVERS` so it learns
it). Add the public host name to `ISOPOLIS_ALLOWED_HOSTS`. Anyone with an invite link can join a
city; a city's id is 128 random bits, and its owner rights are a token kept in the owner's browser.

## Limits

16 players per city (more can watch in a queue of 8 and are let in when a place frees), 4 per
address, 64 WebSocket connections and 64 WebRTC connections in all; frames of at most 64 KB from a
client, token buckets for frames, bytes, commands (20/s), chat lines and joins; a client that keeps
going over a limit is disconnected. Every command is checked by the server (role, the city's
options, and a payload validator per command) before it reaches the simulation.
