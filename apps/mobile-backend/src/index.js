import dotenv from 'dotenv';
dotenv.config();

import express from 'express';
import cors from 'cors';
import { createServer } from 'http';
import pool from './db.js';
import initWebSocket from './ws.js';
import { init as initPush } from './push.js';

const app = express();
const PORT = process.env.PORT || 3022;

const corsOrigins = process.env.CORS_ORIGIN
  ? process.env.CORS_ORIGIN.split(',').map((o) => o.trim())
  : '*';

app.use(cors({ origin: corsOrigins }));
app.use(express.json());

app.get('/api/health', async (req, res) => {
  try {
    const dbResult = await pool.query('SELECT NOW()');
    res.json({
      status: 'ok',
      service: 'mobile-backend',
      db: 'connected',
      time: dbResult.rows[0].now,
    });
  } catch (err) {
    res.status(503).json({
      status: 'error',
      service: 'mobile-backend',
      db: 'disconnected',
      error: err.message,
    });
  }
});

const server = createServer(app);

initWebSocket(server);
initPush();

server.listen(PORT, () => {
  console.log(`[mobile-backend] HTTP server listening on port ${PORT}`);
  console.log(`[mobile-backend] WebSocket endpoint: ws://localhost:${PORT}/ws`);
});

process.on('SIGTERM', async () => {
  console.log('[mobile-backend] SIGTERM received, shutting down...');
  server.close();
  await pool.end();
  process.exit(0);
});

process.on('SIGINT', async () => {
  console.log('[mobile-backend] SIGINT received, shutting down...');
  server.close();
  await pool.end();
  process.exit(0);
});
