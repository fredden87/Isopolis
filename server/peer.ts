/**
 * One client connection as the city server sees it, whatever carries it: a WebSocket on `/mp`
 * (server/plugin.ts) or a WebRTC data channel through geckos.io (server/geckos.ts).
 */
export type PeerTransport = 'ws' | 'webrtc';

export interface ServerPeer {
  readonly transport: PeerTransport;
  /** The client's address (server/hosts.ts clientAddress), for the per-address limit. */
  readonly address: string | null;
  /**
   * Sends one whole frame. `reliable`: it must arrive, in order (everything except cursors and
   * pongs). Over the WebSocket every frame is reliable.
   */
  send(bytes: Uint8Array, reliable: boolean): void;
  /** Bytes queued for this client and not yet sent (back-pressure: a slow client is resynced). */
  buffered(): number;
  isOpen(): boolean;
  /** Closes the connection, telling the client why. */
  close(reason: string): void;
  /** Drops the connection at once. */
  terminate(): void;
  onMessage: ((bytes: Uint8Array) => void) | null;
  /** Fires once when the connection is gone; `reason` 'left' when the client said goodbye. */
  onClose: ((reason?: string) => void) | null;
}
