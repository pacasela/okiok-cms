import type { LegacyAny } from '@/lib/legacyTypes';
/**
 * WebSocket client singleton for real-time updates.
 * Connects to /ws with JWT cookie auth, auto-reconnects, manages rooms.
 *
 * Подписки хранятся в Map и переотправляются при каждом onopen — команды,
 * отправленные во время CONNECTING, больше не теряются, а реконнект не
 * оставляет клиента «без комнат».
 *
 * Events emitted:
 *   connected, new_message, notification, pong, error, disconnected
 */

type EventCallback = (data: LegacyAny) => void;
interface Subscription {
  channel: string;
  id: string | number;
}

class SocketService {
  private ws: WebSocket | null = null;
  private listeners = new Map<string, Set<EventCallback>>();
  private subscriptions = new Map<string, Subscription>();
  private reconnectAttempts = 0;
  private maxReconnectAttempts = 10;
  private reconnectTimeout: ReturnType<typeof setTimeout> | null = null;
  private pingInterval: ReturnType<typeof setInterval> | null = null;
  private _isConnected = false;
  private _intendedClose = false;

  get isConnected() {
    return this._isConnected;
  }

  private subscriptionKey(channel: string, id: string | number): string {
    return `${channel}:${String(id)}`;
  }

  connect() {
    if (this._intendedClose) return;
    // Не создаём второй сокет: CONNECTING/OPEN — уже живое соединение.
    if (
      this.ws &&
      (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)
    ) {
      return;
    }

    // Auth rides on the httpOnly cookie (sent automatically on same-origin
    // WS upgrade). The token must NOT go into the URL: query strings end up
    // in nginx/system logs, leaking credentials.
    try {
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const url = `${proto}//${window.location.host}/ws`;

      this.ws = new WebSocket(url);

      this.ws.onopen = () => {
        this._isConnected = true;
        this.reconnectAttempts = 0;
        this.startPing();
        this.resubscribeAll();
        this.emit('connected', { type: 'connected' });
      };

      this.ws.onmessage = (event) => {
        try {
          const data = JSON.parse(event.data);
          this.emit(data.type, data);
        } catch {
          // ignore malformed messages
        }
      };

      this.ws.onclose = () => {
        this._isConnected = false;
        this.stopPing();
        this.ws = null;
        this.emit('disconnected', { type: 'disconnected' });
        if (!this._intendedClose) this.attemptReconnect();
      };

      this.ws.onerror = () => {
        this._isConnected = false;
      };
    } catch {
      // connection failed
      this.ws = null;
    }
  }

  disconnect() {
    this._intendedClose = true;
    if (this.reconnectTimeout) {
      clearTimeout(this.reconnectTimeout);
      this.reconnectTimeout = null;
    }
    this.stopPing();
    if (this.ws) {
      const ws = this.ws;
      this.ws = null;
      ws.onclose = null;
      ws.close();
    }
    this._isConnected = false;
  }

  /** Re-enable auto-reconnect (e.g. after user logs in). */
  reset() {
    this._intendedClose = false;
  }

  send(data: Record<string, unknown>) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(data));
    }
  }

  private resubscribeAll() {
    for (const sub of this.subscriptions.values()) {
      this.send({ type: 'subscribe', channel: sub.channel, id: sub.id });
    }
  }

  subscribe(channel: string, id: string | number) {
    this.subscriptions.set(this.subscriptionKey(channel, id), { channel, id });
    this.send({ type: 'subscribe', channel, id });
  }

  unsubscribe(channel: string, id: string | number) {
    this.subscriptions.delete(this.subscriptionKey(channel, id));
    this.send({ type: 'unsubscribe', channel, id });
  }

  placeBid(auctionId: string | number, amount: number) {
    this.send({ type: 'place_bid', auctionId, amount });
  }

  on(event: string, callback: EventCallback): () => void {
    if (!this.listeners.has(event)) {
      this.listeners.set(event, new Set());
    }
    this.listeners.get(event)!.add(callback);
    return () => {
      this.listeners.get(event)?.delete(callback);
    };
  }

  private emit(event: string, data: LegacyAny) {
    this.listeners.get(event)?.forEach((cb) => {
      try {
        cb(data);
      } catch {
        // swallow listener errors
      }
    });
  }

  private startPing() {
    this.pingInterval = setInterval(() => {
      this.send({ type: 'ping' });
    }, 25000);
  }

  private stopPing() {
    if (this.pingInterval) clearInterval(this.pingInterval);
    this.pingInterval = null;
  }

  private attemptReconnect() {
    if (this._intendedClose || this.reconnectAttempts >= this.maxReconnectAttempts) return;
    this.reconnectAttempts++;
    const delay = Math.min(1000 * Math.pow(2, this.reconnectAttempts), 30000);
    this.reconnectTimeout = setTimeout(() => {
      this.reconnectTimeout = null;
      this._intendedClose = false;
      this.connect();
    }, delay);
  }
}

export const socket = new SocketService();
