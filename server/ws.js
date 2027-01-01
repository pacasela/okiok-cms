import './env.js';
import { WebSocketServer } from 'ws';
import pool from './db.js';
import { sessionIsValid, verifyToken } from './auth.js';

// Fail-closed JWT secret: refuse to run the WS auth without a configured secret.
if (!process.env.JWT_SECRET) {
  throw new Error('[SECURITY] JWT_SECRET is not set in the environment');
}

// WS-handshake adheres to the same origin policy as HTTP CORS. Requests
// without Origin (native mobile clients) stay allowed.
function originAllowed(originHeader) {
  if (!originHeader) return true;
  let origin;
  try { origin = new URL(originHeader).origin; } catch { return false; }
  const isProd = process.env.NODE_ENV === 'production';
  const configured = (process.env.CORS_ORIGIN || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    // Прод не должен принимать http-origin даже если он случайно попал в env —
    // та же политика, что и в CORS-мидлвеере app.js.
    .filter((o) => !isProd || o.startsWith('https://'));
  const allowed = new Set([
    'https://okiok.ru',
    'https://www.okiok.ru',
    ...(process.env.APP_URL ? [new URL(process.env.APP_URL).origin] : []),
    ...configured,
  ]);
  if (process.env.NODE_ENV !== 'production') {
    for (const local of ['http://localhost:5173', 'http://127.0.0.1:5173', 'http://localhost:3021', 'http://127.0.0.1:3021']) {
      allowed.add(local);
    }
  }
  return allowed.has(origin);
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// userId → Set<WebSocket>
const clients = new Map();
// roomKey (e.g. "auction:123", "conversation:456") → Set<WebSocket>
const rooms = new Map();

function roomKey(channel, id) {
  return `${channel}:${id}`;
}

// JWT is only an identity claim: the actual block state and role always come
// from the profiles table, both on handshake and on every room subscription.
// This way a ban/demotion takes effect even for sockets opened before it.
async function currentProfile(userId) {
  if (!userId) return null;
  const { rows } = await pool.query(
    'SELECT id, role, is_blocked FROM profiles WHERE id = $1',
    [userId]
  );
  const profile = rows[0];
  if (!profile || profile.is_blocked) return null;
  return profile;
}

function send(ws, msg) {
  if (ws.readyState === 1) {
    ws.send(JSON.stringify(msg));
  }
}

function broadcastToRoom(channel, id, message) {
  const key = roomKey(channel, id);
  const members = rooms.get(key);
  if (!members) return;
  const payload = JSON.stringify(message);
  for (const ws of members) {
    if (ws.readyState === 1) ws.send(payload);
  }
}

function sendToUser(userId, message) {
  const sockets = clients.get(String(userId));
  if (!sockets) return;
  const payload = JSON.stringify(message);
  for (const ws of sockets) {
    if (ws.readyState === 1) ws.send(payload);
  }
}

function joinRoom(ws, channel, id) {
  const key = roomKey(channel, id);
  if (!rooms.has(key)) rooms.set(key, new Set());
  rooms.get(key).add(ws);
  if (!ws._rooms) ws._rooms = new Set();
  ws._rooms.add(key);
}

function leaveRoom(ws, channel, id) {
  const key = roomKey(channel, id);
  const members = rooms.get(key);
  if (members) {
    members.delete(ws);
    if (members.size === 0) rooms.delete(key);
  }
  if (ws._rooms) ws._rooms.delete(key);
}

function leaveAllRooms(ws) {
  if (!ws._rooms) return;
  for (const key of ws._rooms) {
    const members = rooms.get(key);
    if (members) {
      members.delete(ws);
      if (members.size === 0) rooms.delete(key);
    }
  }
  ws._rooms.clear();
}

// Close every socket of a user and remove it from all rooms immediately.
// Called by admin/operator handlers on ban, unban or session revocation so a
// blocked user cannot keep listening through a socket opened before the ban.
export function disconnectUser(userId) {
  const key = String(userId);
  const sockets = clients.get(key);
  if (!sockets || sockets.size === 0) return 0;
  let closed = 0;
  for (const ws of [...sockets]) {
    // Leave rooms before closing: close() is asynchronous, but broadcasts
    // must stop right now.
    leaveAllRooms(ws);
    clients.get(key)?.delete(ws);
    try {
      ws.close(4001, 'Сессия отозвана');
    } catch {
      try { ws.terminate(); } catch { /* already gone */ }
    }
    closed += 1;
  }
  if (clients.get(key)?.size === 0) clients.delete(key);
  console.log(`[ws] Disconnected userId=${key} (${closed} socket(s))`);
  return closed;
}

// Simple per-connection rate limiter (sliding window token bucket).
// Returns an "allow" function that yields true while the client is within
// limits, false once they exceed them within the window.
function createRateLimiter(limit, windowMs) {
  let count = 0;
  let windowStart = Date.now();
  return function allow() {
    const now = Date.now();
    if (now - windowStart >= windowMs) {
      count = 0;
      windowStart = now;
    }
    if (count >= limit) return false;
    count += 1;
    return true;
  };
}

/**
 * Access control for room subscriptions.
 *
 * Rooms receive private data:
 *   user:<id>          — personal notifications (order/payout updates);
 *   conversation:<id>  — private messages, incl. support tickets.
 * Without this check any connected user could subscribe to someone else's
 * user/conversation room and eavesdrop on their messages.
 */
async function canSubscribe(ws, channel, id) {
  // Re-read the profile on every subscription: a socket may have been opened
  // before the account was blocked or its role was changed.
  let profile;
  try {
    profile = await currentProfile(ws.userId);
  } catch {
    return false; // fail closed if the DB is unavailable
  }
  if (!profile) return false;

  switch (channel) {
    case 'user':
      // Only your own personal room.
      return String(id) === String(profile.id);

    case 'conversation': {
      if (!UUID_RE.test(String(id))) return false;
      const { rows } = await pool.query(
        `SELECT buyer_id, seller_id, is_support, assigned_operator_id
         FROM conversations WHERE id = $1`,
        [id]
      );
      const conv = rows[0];
      if (!conv) return false;
      if (conv.buyer_id === profile.id || conv.seller_id === profile.id) return true;
      if (conv.assigned_operator_id === profile.id) return true;
      // Support tickets: staff access uses the DB role, never the role baked
      // into the JWT (a demoted operator must lose access immediately).
      if (conv.is_support && ['admin', 'operator', 'senior_operator'].includes(profile.role)) return true;
      return false;
    }

    default:
      // Unknown channels are rejected — no free-form room joining.
      return false;
  }
}

// Extract the auth token from the Cookie header (preferred — the httpOnly
// auth cookie is sent automatically by the browser and never appears in
// server/proxy logs like a ?token= query parameter would).
function tokenFromCookie(cookieHeader) {
  if (!cookieHeader) return null;
  for (const part of cookieHeader.split(';')) {
    const eq = part.indexOf('=');
    if (eq === -1) continue;
    if (part.slice(0, eq).trim() === 'token') {
      return decodeURIComponent(part.slice(eq + 1).trim());
    }
  }
  return null;
}

// Safe alternative to ?token= for native clients: pass the JWT explicitly as a
// WebSocket subprotocol (`access_token.<jwt>`). Unlike a query parameter it does
// not end up in nginx/access logs, browser history or Referer headers.
function tokenFromSubprotocol(header) {
  if (!header) return null;
  for (const part of String(header).split(',')) {
    const value = part.trim();
    if (value.startsWith('access_token.')) return value.slice('access_token.'.length);
  }
  return null;
}

export default function initWebSocket(server) {
  const wss = new WebSocketServer({ noServer: true });

  server.on('upgrade', async (request, socket, head) => {
    const url = new URL(request.url, `http://${request.headers.host}`);

    if (url.pathname !== '/ws') {
      socket.destroy();
      return;
    }

    // CSWSH defense-in-depth: reject cross-site browser upgrades by Origin.
    if (!originAllowed(request.headers.origin)) {
      socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
      socket.destroy();
      return;
    }

    // Cookie (browser) and Sec-WebSocket-Protocol (native client) are the only
    // accepted token channels. ?token= is an insecure legacy fallback: keep it
    // for local development only, with a loud warning, never in production.
    let token = tokenFromCookie(request.headers.cookie)
      || tokenFromSubprotocol(request.headers['sec-websocket-protocol']);
    if (!token && process.env.NODE_ENV !== 'production' && url.searchParams.get('token')) {
      console.warn('[ws] ?token= в query устарел и небезопасно — используйте cookie или Sec-WebSocket-Protocol: access_token.<jwt>');
      token = url.searchParams.get('token');
    }
    if (!token) {
      socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
      socket.destroy();
      return;
    }

    let claims;
    try {
      // Единая проверка с HTTP: audience 'api' + type 'session'. Email/reset
      // токены и токены других приложений не подходят для WS.
      claims = verifyToken(token, 'api');
    } catch {
      socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
      socket.destroy();
      return;
    }

    // A JWT alone must not be enough: revoked (logout) or expired sessions are
    // rejected here exactly like in the HTTP auth middleware.
    let profile;
    try {
      if (!(await sessionIsValid(token))) {
        socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
        socket.destroy();
        return;
      }
      // is_blocked / role come from the DB, not from the token. Blocked users
      // and stale roles can no longer open a socket.
      profile = await currentProfile(claims.id || claims.userId);
    } catch {
      // Fail closed on DB errors — never open an unverified socket.
      socket.write('HTTP/1.1 503 Service Unavailable\r\n\r\n');
      socket.destroy();
      return;
    }
    if (!profile) {
      socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
      socket.destroy();
      return;
    }

    wss.handleUpgrade(request, socket, head, (ws) => {
      ws.userId = profile.id;
      ws.userRole = profile.role;
      wss.emit('connection', ws, request);
    });
  });

  wss.on('connection', (ws) => {
    const userId = String(ws.userId);
    console.log(`[ws] Client connected: userId=${userId}`);

    // Track this socket under the user
    if (!clients.has(userId)) clients.set(userId, new Set());
    clients.get(userId).add(ws);

    ws._rooms = new Set();

    // Per-connection rate limit: cap total messages to prevent spam
    // and API abuse over the socket.
    const msgLimiter = createRateLimiter(60, 10000); // 60 msgs / 10s

    // Auto-join user's personal room for notifications / order updates
    joinRoom(ws, 'user', userId);

    send(ws, { type: 'connected', userId: ws.userId });

    ws.on('message', async (raw) => {
      if (!msgLimiter()) {
        send(ws, { type: 'error', message: 'Слишком много сообщений, подождите' });
        return;
      }

      let msg;
      try {
        msg = JSON.parse(raw.toString());
      } catch {
        send(ws, { type: 'error', message: 'Invalid JSON' });
        return;
      }

      switch (msg.type) {
        case 'ping':
          send(ws, { type: 'pong' });
          break;

        case 'subscribe': {
          const { channel, id } = msg;
          if (!channel || id == null) {
            send(ws, { type: 'error', message: 'subscribe requires channel and id' });
            break;
          }
          const allowed = await canSubscribe(ws, channel, id);
          if (!allowed) {
            send(ws, { type: 'error', message: 'Подписка запрещена' });
            break;
          }
          joinRoom(ws, channel, id);
          send(ws, { type: 'subscribed', channel, id });
          break;
        }

        case 'unsubscribe': {
          const { channel, id } = msg;
          if (!channel || id == null) {
            send(ws, { type: 'error', message: 'unsubscribe requires channel and id' });
            break;
          }
          leaveRoom(ws, channel, id);
          send(ws, { type: 'unsubscribed', channel, id });
          break;
        }

        case 'join_conversation': {
          // Mobile-client alias over the canonical subscribe protocol.
          const channel = 'conversation';
          const id = msg.conversationId;
          if (id == null || id === '') {
            send(ws, { type: 'error', message: 'subscribe requires id' });
            break;
          }
          const allowed = await canSubscribe(ws, channel, String(id));
          if (!allowed) {
            send(ws, { type: 'error', message: 'Подписка запрещена' });
            break;
          }
          joinRoom(ws, channel, String(id));
          send(ws, { type: 'subscribed', channel, id: String(id) });
          break;
        }

        case 'leave_conversation': {
          const channel = 'conversation';
          const id = msg.conversationId;
          if (id == null || id === '') {
            send(ws, { type: 'error', message: 'unsubscribe requires id' });
            break;
          }
          leaveRoom(ws, channel, String(id));
          send(ws, { type: 'unsubscribed', channel, id: String(id) });
          break;
        }

        case 'typing': {
          // «Печатает…»: транслируем только в комнату диалога, на которую
          // сокет уже подписан (доступ проверен canSubscribe при subscribe).
          const id = String(msg.conversationId || '');
          if (!id) break;
          const key = roomKey('conversation', id);
          const members = rooms.get(key);
          if (!members || !members.has(ws)) break;
          broadcastToRoom('conversation', id, {
            type: 'typing',
            conversationId: id,
            userId: ws.userId,
          });
          break;
        }

        case 'place_bid': {
          // Аукционы и торговля по ним удалены из продукта.
          send(ws, { type: 'error', message: 'Аукционы больше не поддерживаются' });
          break;
        }

        default:
          send(ws, { type: 'error', message: `Unknown type: ${msg.type}` });
      }
    });

    ws.on('close', () => {
      clients.get(userId)?.delete(ws);
      if (clients.get(userId)?.size === 0) clients.delete(userId);
      leaveAllRooms(ws);
      console.log(`[ws] Client disconnected: userId=${userId}`);
    });

    ws.on('error', (err) => {
      console.error(`[ws] Socket error (userId=${userId}):`, err.message);
    });
  });

  console.log('[ws] WebSocket server initialized on /ws');
  return wss;
}

export { broadcastToRoom, sendToUser, clients, rooms };
