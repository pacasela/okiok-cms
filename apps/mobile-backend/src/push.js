export function init() {
  console.log('[push] Push service initialized (stub)');
}

export async function sendPushNotification(userId, title, body, data = {}) {
  console.log(`[push] To user ${userId}: "${title}" — ${body}`, data);
}

export async function sendBroadcastNotification(userIds, title, body, data = {}) {
  console.log(`[push] Broadcast to ${userIds.length} users: "${title}" — ${body}`, data);
}
