import { WebSocketServer } from 'ws';
import jwt from 'jsonwebtoken';
import axios from 'axios';
import pool from './db.js';

// Fail-closed JWT secret: refuse to start without a configured secret so we
// never silently accept unauthenticated WS connections.
const JWT_SECRET = process.env.JWT_SECRET;
if (!JWT_SECRET) {
  throw new Error('[SECURITY] JWT_SECRET is not set in the environment');
}
const MAIN_API_URL = process.env.MAIN_API_URL;

const rooms = new Map();
const lastBidCache = new Map();

function broadcastToRoom(auctionId, message) {
  const clients = rooms.get(String(auctionId));
  if (!clients) return;
  const payload = JSON.stringify(message);
  for (const client of clients) {
    if (client.readyState === 1) {
      client.send(payload);
    }
  }
}

async function pollAuctions() {
  if (rooms.size === 0) return;

  const auctionIds = [...rooms.keys()].filter((id) => rooms.get(id).size > 0);

  for (const auctionId of auctionIds) {
    try {
      const result = await pool.query(
        `SELECT b.id, b.amount, b.user_id, b.created_at, p.name
         FROM bids b
         LEFT JOIN profiles p ON p.id = b.user_id
         WHERE b.auction_id = $1
         ORDER BY b.amount DESC
         LIMIT 1`,
        [auctionId]
      );

      if (result.rows.length === 0) continue;

      const bid = result.rows[0];
      const cacheKey = String(auctionId);
      const cached = lastBidCache.get(cacheKey);

      if (!cached || cached.id !== bid.id || cached.amount !== bid.amount) {
        lastBidCache.set(cacheKey, bid);
        broadcastToRoom(auctionId, {
          type: 'bid_update',
          auctionId: Number(auctionId),
          bid: {
            id: bid.id,
            amount: Number(bid.amount),
            userId: bid.user_id,
            name: bid.name,
            createdAt: bid.created_at,
          },
        });
      }
    } catch (err) {
      console.error(`[ws] Poll error for auction ${auctionId}:`, err.message);
    }
  }
}

function verifyToken(token) {
  try {
    return jwt.verify(token, JWT_SECRET);
  } catch {
    return null;
  }
}

export default function initWebSocket(server) {
  const wss = new WebSocketServer({ noServer: true });

  server.on('upgrade', (request, socket, head) => {
    const url = new URL(request.url, `http://${request.headers.host}`);

    if (url.pathname !== '/ws') {
      socket.destroy();
      return;
    }

    const token = url.searchParams.get('token');
    if (!token) {
      socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
      socket.destroy();
      return;
    }

    const user = verifyToken(token);
    if (!user) {
      socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
      socket.destroy();
      return;
    }

    wss.handleUpgrade(request, socket, head, (ws) => {
      ws.userId = user.id || user.userId;
      ws.originalToken = token;
      wss.emit('connection', ws, request);
    });
  });

  wss.on('connection', (ws) => {
    console.log(`[ws] Client connected: userId=${ws.userId}`);

    ws._rooms = new Set();

    ws.on('message', async (raw) => {
      let msg;
      try {
        msg = JSON.parse(raw.toString());
      } catch {
        ws.send(JSON.stringify({ type: 'error', message: 'Invalid JSON' }));
        return;
      }

      switch (msg.type) {
        case 'ping':
          ws.send(JSON.stringify({ type: 'pong' }));
          break;

        case 'subscribe_auction': {
          const id = String(msg.auctionId);
          if (!rooms.has(id)) rooms.set(id, new Set());
          rooms.get(id).add(ws);
          ws._rooms.add(id);

          ws.send(JSON.stringify({ type: 'subscribed', auctionId: Number(id) }));

          try {
            const result = await pool.query(
              `SELECT b.id, b.amount, b.user_id, b.created_at, p.name
               FROM bids b
               LEFT JOIN profiles p ON p.id = b.user_id
               WHERE b.auction_id = $1
               ORDER BY b.amount DESC
               LIMIT 1`,
              [id]
            );
            if (result.rows.length > 0) {
              const bid = result.rows[0];
              const bidData = {
                id: bid.id,
                amount: Number(bid.amount),
                userId: bid.user_id,
                name: bid.name,
                createdAt: bid.created_at,
              };
              lastBidCache.set(id, bid);
              ws.send(JSON.stringify({ type: 'bid_update', auctionId: Number(id), bid: bidData }));
            }
          } catch (err) {
            console.error(`[ws] Error fetching initial bid for auction ${id}:`, err.message);
          }
          break;
        }

        case 'unsubscribe_auction': {
          const id = String(msg.auctionId);
          const room = rooms.get(id);
          if (room) {
            room.delete(ws);
            if (room.size === 0) rooms.delete(id);
          }
          ws._rooms.delete(id);
          ws.send(JSON.stringify({ type: 'unsubscribed', auctionId: Number(id) }));
          break;
        }

        case 'join_conversation':
        case 'leave_conversation': {
          const id = String(msg.conversationId || '');
          if (!id) {
            ws.send(JSON.stringify({ type: 'error', message: 'conversationId required' }));
            break;
          }
          const roomKey = `conv:${id}`;
          if (msg.type === 'join_conversation') {
            if (!rooms.has(roomKey)) rooms.set(roomKey, new Set());
            rooms.get(roomKey).add(ws);
            ws._rooms.add(roomKey);
            ws.send(JSON.stringify({ type: 'subscribed', channel: 'conversation', id }));
          } else {
            const room = rooms.get(roomKey);
            if (room) {
              room.delete(ws);
              if (room.size === 0) rooms.delete(roomKey);
            }
            ws._rooms.delete(roomKey);
            ws.send(JSON.stringify({ type: 'unsubscribed', channel: 'conversation', id }));
          }
          break;
        }

        case 'place_bid': {
          const id = String(msg.auctionId);
          const amountNum = Number(msg.amount);
          if (!id || msg.amount == null || !Number.isFinite(amountNum) || amountNum <= 0) {
            ws.send(JSON.stringify({ type: 'error', message: 'Invalid bid amount' }));
            return;
          }
          try {
            const resp = await axios.post(
              `${MAIN_API_URL}/api/auctions/${id}/bid`,
              { amount },
              { headers: { Authorization: `Bearer ${ws.originalToken}` } }
            );
            ws.send(JSON.stringify({ type: 'bid_placed', auctionId: Number(id), data: resp.data }));
          } catch (err) {
            const errMsg = err.response?.data?.error || err.message;
            ws.send(JSON.stringify({ type: 'error', message: `Bid failed: ${errMsg}` }));
          }
          break;
        }

        default:
          ws.send(JSON.stringify({ type: 'error', message: `Unknown message type: ${msg.type}` }));
      }
    });

    ws.on('close', () => {
      for (const roomId of ws._rooms) {
        const room = rooms.get(roomId);
        if (room) {
          room.delete(ws);
          if (room.size === 0) rooms.delete(roomId);
        }
      }
      ws._rooms.clear();
      console.log(`[ws] Client disconnected: userId=${ws.userId}`);
    });

    ws.on('error', (err) => {
      console.error(`[ws] Socket error (userId=${ws.userId}):`, err.message);
    });
  });

  setInterval(pollAuctions, 5000);

  console.log('[ws] WebSocket server initialized on /ws');
  return wss;
}
