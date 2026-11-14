// A plain Node process (no vitest): the real city server bundle with WebRTC on, and real
// node-datachannel clients that cannot reach it over UDP (their candidates are cut from the
// signalling) and give up at random moments. The server must survive every one and hold no peer.
//   node tests/integration/fixtures/abandonedHandshakes.mjs [count]
/* global Response, setTimeout */
import { createServer } from 'node:http';
import { RTCPeerConnection, RTCSessionDescription, RTCIceCandidate } from 'node-datachannel/polyfill';
import geckos from '@geckos.io/client';
import { attachMultiplayer } from '../../../dist-server/server.mjs';

const count = Number(process.argv[2] ?? 25);
const http = createServer();
const mp = attachMultiplayer(http, { workerFile: new URL('../../../dist-server/simWorker.mjs', import.meta.url), dataDir: null, env: {} });
http.on('request', (req, res) => mp.middleware(req, res, () => ((res.statusCode = 404), res.end())));
await new Promise((r) => http.listen(0, '127.0.0.1', r));
const origin = `http://127.0.0.1:${http.address().port}`;
const realFetch = globalThis.fetch;
const strip = (sdp) => sdp.split(/\r?\n/).filter((l) => !l.startsWith('a=candidate') && !l.startsWith('a=end-of-candidates')).join('\r\n');
const json = (body) => new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' } });
globalThis.fetch = async (input, init = {}) => {
  const url = String(input);
  init = { ...init, headers: { ...(init.headers ?? {}), Origin: origin } };
  if (/additional-candidates$/.test(url)) return json([]);
  if (/remote-description$/.test(url) && typeof init.body === 'string') {
    const d = JSON.parse(init.body);
    init.body = JSON.stringify({ ...d, sdp: strip(d.sdp) });
  }
  const res = await realFetch(url, init);
  if (/connections$/.test(url) && init.method === 'POST' && res.ok) {
    const b = await res.json();
    if (b.localDescription) b.localDescription.sdp = strip(b.localDescription.sdp);
    return json(b);
  }
  return res;
};
Object.assign(globalThis, { RTCPeerConnection, RTCSessionDescription, RTCIceCandidate });
for (let deadline = Date.now() + 10000; !mp.geckos && Date.now() < deadline; ) await new Promise((r) => setTimeout(r, 50));
if (!mp.geckos) throw new Error('WebRTC did not start');
for (let i = 0; i < count; i++) {
  const ch = geckos({ url: origin, port: null });
  ch.onConnect(() => undefined);
  await new Promise((r) => setTimeout(r, 50 + Math.random() * 1500));
  try {
    ch.close();
  } catch {
    // never opened
  }
}
for (let deadline = Date.now() + 30000; mp.geckos.peers() > 0 && Date.now() < deadline; ) await new Promise((r) => setTimeout(r, 100));
console.log(`survived ${count} abandoned handshakes; peers ${mp.geckos.peers()}`);
await mp.close();
http.close();
process.exit(0);
