import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, stopServer, client, uniqueEmail, integrationOpts, withDb } from './harness.js';

after(() => stopServer());

test('chats: сообщения доступны только участникам диалога', integrationOpts, async () => {
  await startServer();

  const seller = client();
  const buyer = client();
  const stranger = client();

  const sellerReg = await seller.post('/auth/register', {
    email: uniqueEmail('it-seller'), password: 'TestPass12345', name: 'Seller',
  });
  const sellerId = sellerReg.data.user.id;
  await buyer.post('/auth/register', { email: uniqueEmail('it-buyer'), password: 'TestPass12345', name: 'Buyer' });
  await stranger.post('/auth/register', { email: uniqueEmail('it-stranger2'), password: 'TestPass12345', name: 'Stranger' });

  const created = await seller.post('/listings', { title: 'Chat listing ' + Date.now() });
  const listingId = created.data.listing.id;
  // Объявление должно быть публичным, чтобы с ним можно было начать переписку.
  await withDb((db) => db.query(`UPDATE listings SET status = 'active' WHERE id = $1`, [listingId]));

  const conv = await buyer.post('/conversations', { listing_id: listingId, seller_id: sellerId });
  assert.equal(conv.status, 201, JSON.stringify(conv.data));
  const convId = conv.data.conversation.id;
  assert.ok(convId);

  const sent = await buyer.post(`/conversations/${convId}/messages`, { body: 'Здравствуйте, товар актуален?' });
  assert.ok([200, 201].includes(sent.status), `отправка: ${sent.status}`);

  const sellerRead = await seller.get(`/conversations/${convId}/messages`);
  assert.equal(sellerRead.status, 200);
  assert.ok(JSON.stringify(sellerRead.data).includes('актуален'), 'продавец видит сообщение');

  const strangerRead = await stranger.get(`/conversations/${convId}/messages`);
  assert.equal(strangerRead.status, 403);

  const strangerSend = await stranger.post(`/conversations/${convId}/messages`, { body: 'я чужой' });
  assert.equal(strangerSend.status, 403);

  const empty = await buyer.post(`/conversations/${convId}/messages`, { body: '   ' });
  assert.equal(empty.status, 400);

  const self = await seller.post('/conversations', { listing_id: listingId, seller_id: sellerId });
  assert.equal(self.status, 400);

  const anon = client();
  const anonRead = await anon.get(`/conversations/${convId}/messages`);
  assert.equal(anonRead.status, 401);
});
