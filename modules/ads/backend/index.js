import express from 'express';

function asText(value, max = 2000) {
  if (value === null || value === undefined) return '';
  const text = String(value).trim();
  return text.length > max ? text.slice(0, max) : text;
}

function asNullableText(value, max = 2000) {
  const text = asText(value, max);
  return text === '' ? null : text;
}

function asInt(value, fallback = 0) {
  if (value === null || value === undefined || value === '') return fallback;
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.trunc(n);
}

function asBool(value, fallback = false) {
  if (typeof value === 'boolean') return value;
  if (value === 'true' || value === '1' || value === 1) return true;
  if (value === 'false' || value === '0' || value === 0) return false;
  return fallback;
}

function asJson(value, fallback) {
  if (value === null || value === undefined || value === '') return fallback;
  if (typeof value === 'object') return value;
  try {
    const parsed = JSON.parse(String(value));
    return parsed ?? fallback;
  } catch {
    return fallback;
  }
}

function isUuid(value) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(value ?? ''));
}

function isSafeTargetUrl(value) {
  if (value === null || value === undefined || value === '') return true;
  const url = String(value).trim();
  if (/^https?:\/\//i.test(url)) return true;
  if (url.startsWith('/') && !url.startsWith('//')) return true;
  return false;
}

function isSafeImageUrl(value) {
  if (value === null || value === undefined || value === '') return true;
  const url = String(value).trim();
  if (/^https?:\/\//i.test(url)) return true;
  if (url.startsWith('/uploads/')) return true;
  return false;
}

function isDateLike(value) {
  if (value === null || value === undefined || value === '') return true;
  return Number.isFinite(Date.parse(String(value)));
}

function normalizeDevices(value) {
  const allowed = new Set(['desktop', 'tablet', 'mobile']);
  const arr = Array.isArray(value) ? value : (typeof value === 'string' ? [value] : []);
  const out = arr.map((v) => String(v).toLowerCase()).filter((v) => allowed.has(v));
  return out.length ? Array.from(new Set(out)) : ['desktop', 'tablet', 'mobile'];
}

function badRequest(res, message) {
  return res.status(400).json({ error: message });
}

function pickCampaignRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    slot_id: row.slot_id,
    name: row.name,
    type: row.type,
    status: row.status,
    image_url: row.image_url,
    mobile_image_url: row.mobile_image_url,
    title: row.title,
    description: row.description,
    cta_text: row.cta_text,
    target_url: row.target_url,
    starts_at: row.starts_at,
    ends_at: row.ends_at,
    priority: row.priority,
    sort_order: row.sort_order,
    is_active: row.is_active,
    auto_rotate: row.auto_rotate,
    rotation_interval_ms: row.rotation_interval_ms,
    devices: row.devices ?? ['desktop', 'tablet', 'mobile'],
    regions: row.regions ?? null,
    audience: row.audience ?? null,
    max_impressions: row.max_impressions,
    impression_count: row.impression_count ?? 0,
    click_count: row.click_count ?? 0,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

function pickPopupRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    name: row.name,
    title: row.title,
    body: row.body,
    image_url: row.image_url,
    cta_text: row.cta_text,
    target_url: row.target_url,
    is_active: row.is_active,
    priority: row.priority,
    start_at: row.start_at,
    end_at: row.end_at,
    delay_seconds: row.delay_seconds,
    visible_seconds: row.visible_seconds,
    logic: row.logic,
    conditions: row.conditions ?? {},
    frequency: row.frequency ?? {},
    audience: row.audience ?? null,
    regions: row.regions ?? null,
    devices: row.devices ?? ['desktop', 'tablet', 'mobile'],
    impression_count: row.impression_count ?? 0,
    click_count: row.click_count ?? 0,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

function validateCampaignPayload(body, { partial = false } = {}) {
  const data = body && typeof body === 'object' ? body : {};
  const out = {};

  const set = (key, value) => {
    if (value !== undefined) out[key] = value;
  };

  if (!partial || 'slot_id' in data || 'slotId' in data) {
    const slotId = asText(data.slot_id ?? data.slotId, 64);
    if (!partial && !slotId) return { error: 'Не указан рекламный слот' };
    if (slotId) set('slot_id', slotId);
  }
  if (!partial || 'name' in data) {
    const name = asText(data.name, 200);
    if (!partial && !name) return { error: 'Укажите название кампании' };
    if (name) set('name', name);
  }
  if ('type' in data) {
    const type = asText(data.type, 30) || 'banner';
    if (!['banner', 'image', 'html', 'video'].includes(type)) return { error: 'Недопустимый тип кампании' };
    set('type', type);
  }
  if ('status' in data) {
    const status = asText(data.status, 30) || 'active';
    if (!['draft', 'active', 'paused', 'archived'].includes(status)) return { error: 'Недопустимый статус кампании' };
    set('status', status);
  }
  if ('title' in data) set('title', asText(data.title, 300));
  if ('description' in data) set('description', asText(data.description, 2000));
  if ('cta_text' in data || 'ctaText' in data) set('cta_text', asText(data.cta_text ?? data.ctaText, 120));
  if ('target_url' in data || 'targetUrl' in data) {
    const url = asNullableText(data.target_url ?? data.targetUrl, 2048);
    if (!isSafeTargetUrl(url)) return { error: 'Недопустимая ссылка перехода' };
    set('target_url', url);
  }
  if ('image_url' in data || 'imageUrl' in data) {
    const url = asNullableText(data.image_url ?? data.imageUrl, 2048);
    if (!isSafeImageUrl(url)) return { error: 'Недопустимый URL изображения' };
    set('image_url', url);
  }
  if ('mobile_image_url' in data || 'mobileImageUrl' in data) {
    const url = asNullableText(data.mobile_image_url ?? data.mobileImageUrl, 2048);
    if (!isSafeImageUrl(url)) return { error: 'Недопустимый URL мобильного изображения' };
    set('mobile_image_url', url);
  }
  if ('starts_at' in data || 'startsAt' in data) {
    const value = asNullableText(data.starts_at ?? data.startsAt, 80);
    if (!isDateLike(value)) return { error: 'Некорректная дата начала' };
    set('starts_at', value);
  }
  if ('ends_at' in data || 'endsAt' in data) {
    const value = asNullableText(data.ends_at ?? data.endsAt, 80);
    if (!isDateLike(value)) return { error: 'Некорректная дата окончания' };
    set('ends_at', value);
  }
  if ('priority' in data) set('priority', asInt(data.priority, 0));
  if ('sort_order' in data || 'sortOrder' in data) set('sort_order', asInt(data.sort_order ?? data.sortOrder, 0));
  if ('is_active' in data || 'isActive' in data) set('is_active', asBool(data.is_active ?? data.isActive, true));
  if ('auto_rotate' in data || 'autoRotate' in data) set('auto_rotate', asBool(data.auto_rotate ?? data.autoRotate, false));
  if ('rotation_interval_ms' in data || 'rotationIntervalMs' in data) {
    const ms = asInt(data.rotation_interval_ms ?? data.rotationIntervalMs, 5000);
    set('rotation_interval_ms', ms < 1000 ? 1000 : ms);
  }
  if ('devices' in data) set('devices', normalizeDevices(data.devices));
  if ('regions' in data) set('regions', asJson(data.regions, null));
  if ('audience' in data) set('audience', asJson(data.audience, null));
  if ('max_impressions' in data || 'maxImpressions' in data) {
    const raw = data.max_impressions ?? data.maxImpressions;
    const val = raw === '' || raw === null || raw === undefined ? null : asInt(raw, null);
    set('max_impressions', val === null ? null : Math.max(0, val));
  }

  if (!partial) {
    set('status', out.status ?? 'active');
    set('type', out.type ?? 'banner');
    set('is_active', out.is_active ?? true);
    set('auto_rotate', out.auto_rotate ?? false);
    set('rotation_interval_ms', out.rotation_interval_ms ?? 5000);
    set('devices', out.devices ?? ['desktop', 'tablet', 'mobile']);
    set('priority', out.priority ?? 0);
    set('sort_order', out.sort_order ?? 0);
  }

  return { data: out };
}

function validatePopupPayload(body, { partial = false } = {}) {
  const data = body && typeof body === 'object' ? body : {};
  const out = {};
  const set = (key, value) => {
    if (value !== undefined) out[key] = value;
  };

  if (!partial || 'name' in data) {
    const name = asText(data.name, 200);
    if (!partial && !name) return { error: 'Укажите название уведомления' };
    if (name) set('name', name);
  }
  if ('title' in data) set('title', asText(data.title, 300));
  if ('body' in data) set('body', asText(data.body, 2000));
  if ('cta_text' in data || 'ctaText' in data) set('cta_text', asText(data.cta_text ?? data.ctaText, 120));
  if ('target_url' in data || 'targetUrl' in data) {
    const url = asNullableText(data.target_url ?? data.targetUrl, 2048);
    if (!isSafeTargetUrl(url)) return { error: 'Недопустимая ссылка перехода' };
    set('target_url', url);
  }
  if ('image_url' in data || 'imageUrl' in data) {
    const url = asNullableText(data.image_url ?? data.imageUrl, 2048);
    if (!isSafeImageUrl(url)) return { error: 'Недопустимый URL изображения' };
    set('image_url', url);
  }
  if ('is_active' in data || 'isActive' in data) set('is_active', asBool(data.is_active ?? data.isActive, true));
  if ('priority' in data) set('priority', asInt(data.priority, 0));
  if ('start_at' in data || 'startAt' in data) {
    const value = asNullableText(data.start_at ?? data.startAt, 80);
    if (!isDateLike(value)) return { error: 'Некорректная дата начала' };
    set('start_at', value);
  }
  if ('end_at' in data || 'endAt' in data) {
    const value = asNullableText(data.end_at ?? data.endAt, 80);
    if (!isDateLike(value)) return { error: 'Некорректная дата окончания' };
    set('end_at', value);
  }
  if ('delay_seconds' in data || 'delaySeconds' in data) set('delay_seconds', Math.max(0, asInt(data.delay_seconds ?? data.delaySeconds, 0)));
  if ('visible_seconds' in data || 'visibleSeconds' in data) set('visible_seconds', Math.max(1, asInt(data.visible_seconds ?? data.visibleSeconds, 8)));
  if ('logic' in data) {
    const logic = String(data.logic || 'AND').toUpperCase();
    if (!['AND', 'OR'].includes(logic)) return { error: 'Логика условий должна быть AND или OR' };
    set('logic', logic);
  }
  if ('conditions' in data) set('conditions', asJson(data.conditions, {}));
  if ('frequency' in data) set('frequency', asJson(data.frequency, {}));
  if ('audience' in data) set('audience', asJson(data.audience, null));
  if ('regions' in data) set('regions', asJson(data.regions, null));
  if ('devices' in data) set('devices', normalizeDevices(data.devices));

  if (!partial) {
    set('is_active', out.is_active ?? true);
    set('priority', out.priority ?? 0);
    set('delay_seconds', out.delay_seconds ?? 0);
    set('visible_seconds', out.visible_seconds ?? 8);
    set('logic', out.logic ?? 'AND');
    set('conditions', out.conditions ?? {});
    set('frequency', out.frequency ?? {});
    set('devices', out.devices ?? ['desktop', 'tablet', 'mobile']);
  }

  return { data: out };
}

export default async function register(ctx) {
  const { pool, auth, adminOnly, asyncHandler } = ctx;
  const publicRouter = express.Router();
  const adminRouter = express.Router();

  adminRouter.use(auth, adminOnly);

  // -------- Публичные эндпоинты --------

  publicRouter.get('/slots', asyncHandler(async (_req, res) => {
    const { rows } = await pool.query(
      `SELECT s.*,
              COALESCE(c.active_count, 0)::int AS active_campaigns
       FROM ad_slots s
       LEFT JOIN (
         SELECT slot_id, COUNT(*)::int AS active_count
         FROM ad_campaigns
         WHERE is_active = true
           AND status = 'active'
           AND (starts_at IS NULL OR starts_at <= now())
           AND (ends_at IS NULL OR ends_at >= now())
         GROUP BY slot_id
       ) c ON c.slot_id = s.id
       WHERE s.is_active = true
       ORDER BY s.sort_order ASC, s.name ASC`
    );
    res.json({ slots: rows });
  }));

  publicRouter.get('/active', asyncHandler(async (req, res) => {
    const slotId = asText(req.query.slot, 64);
    const device = asText(req.query.device, 20).toLowerCase();
    if (!slotId) return badRequest(res, 'Не указан слот');
    if (!['desktop', 'tablet', 'mobile', ''].includes(device)) {
      return badRequest(res, 'Недопустимый тип устройства');
    }
    const region = asNullableText(req.query.region, 120);

    const slotRes = await pool.query(
      'SELECT id, name, description, location, format, settings FROM ad_slots WHERE id = $1 AND is_active = true',
      [slotId]
    );
    if (!slotRes.rows.length) {
      return res.json({ slot: null, campaigns: [] });
    }

    const params = [slotId];
    let where = `slot_id = $1
      AND is_active = true
      AND status = 'active'
      AND (starts_at IS NULL OR starts_at <= now())
      AND (ends_at IS NULL OR ends_at >= now())
      AND (max_impressions IS NULL OR impression_count < max_impressions)`;

    if (device) {
      params.push(device);
      where += ` AND devices ? $${params.length}::text`;
    }
    if (region) {
      params.push(region);
      where += ` AND (regions IS NULL OR jsonb_array_length(regions) = 0 OR regions ? $${params.length}::text)`;
    }

    const { rows } = await pool.query(
      `SELECT * FROM ad_campaigns
       WHERE ${where}
       ORDER BY priority DESC, sort_order ASC, created_at DESC
       LIMIT 50`,
      params
    );

    res.json({ slot: slotRes.rows[0], campaigns: rows.map(pickCampaignRow) });
  }));

  publicRouter.get('/popups', asyncHandler(async (req, res) => {
    const device = asText(req.query.device, 20).toLowerCase();
    if (!['desktop', 'tablet', 'mobile', ''].includes(device)) {
      return badRequest(res, 'Недопустимый тип устройства');
    }
    const region = asNullableText(req.query.region, 120);

    const params = [];
    let where = `is_active = true
      AND (start_at IS NULL OR start_at <= now())
      AND (end_at IS NULL OR end_at >= now())`;

    if (device) {
      params.push(device);
      where += ` AND devices ? $${params.length}::text`;
    }
    if (region) {
      params.push(region);
      where += ` AND (regions IS NULL OR jsonb_array_length(regions) = 0 OR regions ? $${params.length}::text)`;
    }

    const { rows } = await pool.query(
      `SELECT * FROM ad_popups
       WHERE ${where}
       ORDER BY priority DESC, created_at DESC
       LIMIT 50`,
      params
    );

    res.json({ popups: rows.map(pickPopupRow) });
  }));

  publicRouter.get('/shops/promoted', asyncHandler(async (_req, res) => {
    const { rows } = await pool.query(
      `SELECT p.id, p.company_id, p.badge_text, p.priority, p.starts_at, p.ends_at,
              c.id AS company_row_id,
              c.name AS company_name,
              c.slug AS company_slug,
              c.logo AS company_logo,
              c.cover_image AS company_cover_image,
              c.user_id AS owner_user_id
       FROM ad_shop_promotions p
       JOIN companies c ON c.id = p.company_id
       WHERE p.is_active = true
         AND (p.starts_at IS NULL OR p.starts_at <= now())
         AND (p.ends_at IS NULL OR p.ends_at >= now())
       ORDER BY p.priority DESC, p.created_at DESC
       LIMIT 200`
    );

    const items = rows.map((r) => ({
      id: r.id,
      company_id: r.company_id,
      owner_user_id: r.owner_user_id,
      badge_text: r.badge_text || 'Продвигаемый магазин',
      priority: r.priority,
      company: {
        id: r.company_row_id,
        name: r.company_name,
        slug: r.company_slug,
        logo: r.company_logo,
        cover_image: r.company_cover_image,
        user_id: r.owner_user_id,
      },
    }));

    res.json({ promotions: items, shops: items });
  }));

  publicRouter.post('/events', asyncHandler(async (req, res) => {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const eventId = asText(body.eventId ?? body.event_id, 128);
    const type = asText(body.type ?? body.event_type, 20).toLowerCase();
    const campaignId = asNullableText(body.campaignId ?? body.campaign_id, 64);
    const popupId = asNullableText(body.popupId ?? body.popup_id, 64);
    const slotId = asNullableText(body.slotId ?? body.slot_id ?? body.slot, 64);
    const deviceType = asNullableText(body.deviceType ?? body.device_type ?? body.device, 20);
    const sessionId = asNullableText(body.sessionId ?? body.session_id, 128);

    if (!eventId || eventId.length < 8) return badRequest(res, 'Некорректный eventId');
    if (!['impression', 'click', 'close'].includes(type)) return badRequest(res, 'Недопустимый тип события');
    if (!campaignId && !popupId) return badRequest(res, 'Нужен campaignId или popupId');
    if (campaignId && !isUuid(campaignId)) return badRequest(res, 'Некорректный campaignId');
    if (popupId && !isUuid(popupId)) return badRequest(res, 'Некорректный popupId');

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const dedup = await client.query(
        'INSERT INTO ad_event_dedup (event_key) VALUES ($1) ON CONFLICT DO NOTHING RETURNING event_key',
        [eventId]
      );
      if (!dedup.rows.length) {
        await client.query('COMMIT');
        return res.json({ ok: true, recorded: false, duplicate: true });
      }

      await client.query(
        `INSERT INTO ad_events (campaign_id, popup_id, event_type, slot_id, device_type, session_id, user_id)
         VALUES ($1,$2,$3,$4,$5,$6,$7)`,
        [campaignId, popupId, type, slotId, deviceType, sessionId, req.user?.id ?? null]
      );

      if (campaignId) {
        if (type === 'impression') {
          await client.query('UPDATE ad_campaigns SET impression_count = impression_count + 1 WHERE id = $1', [campaignId]);
        } else if (type === 'click') {
          await client.query('UPDATE ad_campaigns SET click_count = click_count + 1 WHERE id = $1', [campaignId]);
        }
      }
      if (popupId) {
        if (type === 'impression') {
          await client.query('UPDATE ad_popups SET impression_count = impression_count + 1 WHERE id = $1', [popupId]);
        } else if (type === 'click') {
          await client.query('UPDATE ad_popups SET click_count = click_count + 1 WHERE id = $1', [popupId]);
        }
      }

      await client.query('COMMIT');
      res.json({ ok: true, recorded: true });
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }));

  // -------- Админ-эндпоинты --------

  adminRouter.get('/overview', asyncHandler(async (_req, res) => {
    const [slots, campaigns, totals, ending, top, disabledSlots] = await Promise.all([
      pool.query('SELECT COUNT(*)::int AS count FROM ad_slots'),
      pool.query(`SELECT COUNT(*)::int AS count FROM ad_campaigns WHERE is_active = true AND status = 'active'`),
      pool.query(`
        SELECT
          COALESCE(SUM(CASE WHEN event_type = 'impression' THEN 1 ELSE 0 END), 0)::int AS impressions,
          COALESCE(SUM(CASE WHEN event_type = 'click' THEN 1 ELSE 0 END), 0)::int AS clicks
        FROM ad_events`),
      pool.query(`
        SELECT id, name, ends_at
        FROM ad_campaigns
        WHERE is_active = true AND ends_at IS NOT NULL AND ends_at <= now() + interval '7 days' AND ends_at >= now()
        ORDER BY ends_at ASC
        LIMIT 10`),
      pool.query(`
        SELECT c.id, c.name, c.slot_id, c.click_count, c.impression_count,
               CASE WHEN c.impression_count > 0
                 THEN ROUND((c.click_count::numeric / c.impression_count::numeric) * 100, 2)
                 ELSE 0 END AS ctr
        FROM ad_campaigns c
        ORDER BY c.click_count DESC, c.impression_count DESC
        LIMIT 10`),
      pool.query('SELECT id, name, location FROM ad_slots WHERE is_active = false ORDER BY sort_order ASC'),
    ]);

    const impressions = totals.rows[0]?.impressions ?? 0;
    const clicks = totals.rows[0]?.clicks ?? 0;
    const ctr = impressions > 0 ? Number(((clicks / impressions) * 100).toFixed(2)) : 0;

    res.json({
      activeCampaigns: campaigns.rows[0]?.count ?? 0,
      slotsCount: slots.rows[0]?.count ?? 0,
      impressions,
      clicks,
      ctr,
      endingSoon: ending.rows,
      disabledSlots: disabledSlots.rows,
      topCampaigns: top.rows,
    });
  }));

  adminRouter.get('/slots', asyncHandler(async (_req, res) => {
    const { rows } = await pool.query(
      `SELECT s.*, COALESCE(c.active_count, 0)::int AS active_campaigns
       FROM ad_slots s
       LEFT JOIN (
         SELECT slot_id, COUNT(*)::int AS active_count
         FROM ad_campaigns
         WHERE is_active = true AND status = 'active'
           AND (starts_at IS NULL OR starts_at <= now())
           AND (ends_at IS NULL OR ends_at >= now())
         GROUP BY slot_id
       ) c ON c.slot_id = s.id
       ORDER BY s.sort_order ASC, s.name ASC`
    );
    res.json({ slots: rows });
  }));

  adminRouter.patch('/slots/:id', asyncHandler(async (req, res) => {
    const id = asText(req.params.id, 64);
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const updates = [];
    const params = [id];
    if ('is_active' in body || 'isActive' in body) {
      params.push(asBool(body.is_active ?? body.isActive, true));
      updates.push(`is_active = $${params.length}`);
    }
    if ('settings' in body) {
      params.push(JSON.stringify(asJson(body.settings, {})));
      updates.push(`settings = $${params.length}::jsonb`);
    }
    if (!updates.length) return badRequest(res, 'Нет полей для обновления');
    updates.push('updated_at = now()');
    const { rows } = await pool.query(
      `UPDATE ad_slots SET ${updates.join(', ')} WHERE id = $1 RETURNING *`,
      params
    );
    if (!rows.length) return res.status(404).json({ error: 'Слот не найден' });
    res.json({ slot: rows[0] });
  }));

  adminRouter.get('/campaigns', asyncHandler(async (_req, res) => {
    const { rows } = await pool.query(
      `SELECT c.*, s.name AS slot_name, s.location AS slot_location
       FROM ad_campaigns c
       LEFT JOIN ad_slots s ON s.id = c.slot_id
       ORDER BY c.created_at DESC
       LIMIT 500`
    );
    res.json({ campaigns: rows });
  }));

  adminRouter.post('/campaigns', asyncHandler(async (req, res) => {
    const validated = validateCampaignPayload(req.body);
    if (validated.error) return badRequest(res, validated.error);
    const d = validated.data;

    const slotOk = await pool.query('SELECT 1 FROM ad_slots WHERE id = $1', [d.slot_id]);
    if (!slotOk.rows.length) return badRequest(res, 'Выбранный слот не существует');

    const { rows } = await pool.query(
      `INSERT INTO ad_campaigns (
         slot_id, name, type, status, image_url, mobile_image_url, title, description, cta_text,
         target_url, starts_at, ends_at, priority, sort_order, is_active, auto_rotate,
         rotation_interval_ms, devices, regions, audience, max_impressions, created_by
       ) VALUES (
         $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18::jsonb,$19::jsonb,$20::jsonb,$21,$22
       ) RETURNING *`,
      [
        d.slot_id, d.name, d.type, d.status, d.image_url ?? null, d.mobile_image_url ?? null,
        d.title ?? '', d.description ?? '', d.cta_text ?? '', d.target_url ?? null,
        d.starts_at ?? null, d.ends_at ?? null, d.priority ?? 0, d.sort_order ?? 0,
        d.is_active ?? true, d.auto_rotate ?? false, d.rotation_interval_ms ?? 5000,
        JSON.stringify(d.devices ?? ['desktop', 'tablet', 'mobile']),
        d.regions == null ? null : JSON.stringify(d.regions),
        d.audience == null ? null : JSON.stringify(d.audience),
        d.max_impressions ?? null,
        req.user?.id ?? null,
      ]
    );
    res.status(201).json({ campaign: pickCampaignRow(rows[0]) });
  }));

  adminRouter.patch('/campaigns/:id', asyncHandler(async (req, res) => {
    const id = asText(req.params.id, 64);
    if (!isUuid(id)) return badRequest(res, 'Некорректный идентификатор кампании');
    const validated = validateCampaignPayload(req.body, { partial: true });
    if (validated.error) return badRequest(res, validated.error);
    const d = validated.data;
    const keys = Object.keys(d);
    if (!keys.length) return badRequest(res, 'Нет полей для обновления');

    if (d.slot_id) {
      const slotOk = await pool.query('SELECT 1 FROM ad_slots WHERE id = $1', [d.slot_id]);
      if (!slotOk.rows.length) return badRequest(res, 'Выбранный слот не существует');
    }

    const params = [id];
    const sets = [];
    for (const key of keys) {
      params.push(
        ['devices', 'regions', 'audience'].includes(key) && d[key] != null
          ? JSON.stringify(d[key])
          : d[key]
      );
      const cast = ['devices', 'regions', 'audience'].includes(key) ? '::jsonb' : '';
      sets.push(`${key} = $${params.length}${cast}`);
    }
    sets.push('updated_at = now()');
    const { rows } = await pool.query(
      `UPDATE ad_campaigns SET ${sets.join(', ')} WHERE id = $1 RETURNING *`,
      params
    );
    if (!rows.length) return res.status(404).json({ error: 'Кампания не найдена' });
    res.json({ campaign: pickCampaignRow(rows[0]) });
  }));

  adminRouter.delete('/campaigns/:id', asyncHandler(async (req, res) => {
    const id = asText(req.params.id, 64);
    if (!isUuid(id)) return badRequest(res, 'Некорректный идентификатор кампании');
    const { rowCount } = await pool.query('DELETE FROM ad_campaigns WHERE id = $1', [id]);
    if (!rowCount) return res.status(404).json({ error: 'Кампания не найдена' });
    res.json({ ok: true });
  }));

  adminRouter.get('/popups', asyncHandler(async (_req, res) => {
    const { rows } = await pool.query('SELECT * FROM ad_popups ORDER BY created_at DESC LIMIT 500');
    res.json({ popups: rows.map(pickPopupRow) });
  }));

  adminRouter.post('/popups', asyncHandler(async (req, res) => {
    const validated = validatePopupPayload(req.body);
    if (validated.error) return badRequest(res, validated.error);
    const d = validated.data;
    const { rows } = await pool.query(
      `INSERT INTO ad_popups (
         name, title, body, image_url, cta_text, target_url, is_active, priority,
         start_at, end_at, delay_seconds, visible_seconds, logic, conditions, frequency,
         audience, regions, devices, created_by
       ) VALUES (
         $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14::jsonb,$15::jsonb,$16::jsonb,$17::jsonb,$18::jsonb,$19
       ) RETURNING *`,
      [
        d.name, d.title ?? '', d.body ?? '', d.image_url ?? null, d.cta_text ?? '',
        d.target_url ?? null, d.is_active ?? true, d.priority ?? 0, d.start_at ?? null,
        d.end_at ?? null, d.delay_seconds ?? 0, d.visible_seconds ?? 8, d.logic ?? 'AND',
        JSON.stringify(d.conditions ?? {}), JSON.stringify(d.frequency ?? {}),
        d.audience == null ? null : JSON.stringify(d.audience),
        d.regions == null ? null : JSON.stringify(d.regions),
        JSON.stringify(d.devices ?? ['desktop', 'tablet', 'mobile']),
        req.user?.id ?? null,
      ]
    );
    res.status(201).json({ popup: pickPopupRow(rows[0]) });
  }));

  adminRouter.patch('/popups/:id', asyncHandler(async (req, res) => {
    const id = asText(req.params.id, 64);
    if (!isUuid(id)) return badRequest(res, 'Некорректный идентификатор уведомления');
    const validated = validatePopupPayload(req.body, { partial: true });
    if (validated.error) return badRequest(res, validated.error);
    const d = validated.data;
    const keys = Object.keys(d);
    if (!keys.length) return badRequest(res, 'Нет полей для обновления');

    const params = [id];
    const sets = [];
    for (const key of keys) {
      const jsonKeys = ['conditions', 'frequency', 'audience', 'regions', 'devices'];
      params.push(jsonKeys.includes(key) && d[key] != null ? JSON.stringify(d[key]) : d[key]);
      sets.push(`${key} = $${params.length}${jsonKeys.includes(key) ? '::jsonb' : ''}`);
    }
    sets.push('updated_at = now()');
    const { rows } = await pool.query(
      `UPDATE ad_popups SET ${sets.join(', ')} WHERE id = $1 RETURNING *`,
      params
    );
    if (!rows.length) return res.status(404).json({ error: 'Уведомление не найдено' });
    res.json({ popup: pickPopupRow(rows[0]) });
  }));

  adminRouter.delete('/popups/:id', asyncHandler(async (req, res) => {
    const id = asText(req.params.id, 64);
    if (!isUuid(id)) return badRequest(res, 'Некорректный идентификатор уведомления');
    const { rowCount } = await pool.query('DELETE FROM ad_popups WHERE id = $1', [id]);
    if (!rowCount) return res.status(404).json({ error: 'Уведомление не найдено' });
    res.json({ ok: true });
  }));

  adminRouter.get('/shops', asyncHandler(async (_req, res) => {
    const { rows } = await pool.query(
      `SELECT p.*, c.name AS company_name, c.slug AS company_slug, c.logo AS company_logo
       FROM ad_shop_promotions p
       LEFT JOIN companies c ON c.id = p.company_id
       ORDER BY p.priority DESC, p.created_at DESC
       LIMIT 500`
    );
    res.json({ promotions: rows });
  }));

  adminRouter.post('/shops', asyncHandler(async (req, res) => {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const companyId = asText(body.companyId ?? body.company_id, 64);
    if (!isUuid(companyId)) return badRequest(res, 'Укажите корректный ID компании');
    const badgeText = asText(body.badgeText ?? body.badge_text, 120) || 'Продвигаемый магазин';
    const priority = asInt(body.priority, 0);
    const startsAt = asNullableText(body.startsAt ?? body.starts_at, 80);
    const endsAt = asNullableText(body.endsAt ?? body.ends_at, 80);
    if (!isDateLike(startsAt) || !isDateLike(endsAt)) return badRequest(res, 'Некорректный период продвижения');
    const isActive = asBool(body.isActive ?? body.is_active, true);

    const { rows } = await pool.query(
      `INSERT INTO ad_shop_promotions (company_id, badge_text, is_active, priority, starts_at, ends_at, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7)
       ON CONFLICT (company_id) DO UPDATE SET
         badge_text = EXCLUDED.badge_text,
         is_active = EXCLUDED.is_active,
         priority = EXCLUDED.priority,
         starts_at = EXCLUDED.starts_at,
         ends_at = EXCLUDED.ends_at,
         updated_at = now()
       RETURNING *`,
      [companyId, badgeText, isActive, priority, startsAt, endsAt, req.user?.id ?? null]
    );
    res.status(201).json({ promotion: rows[0] });
  }));

  adminRouter.patch('/shops/:id', asyncHandler(async (req, res) => {
    const id = asText(req.params.id, 64);
    if (!isUuid(id)) return badRequest(res, 'Некорректный идентификатор');
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const updates = [];
    const params = [id];
    if ('badgeText' in body || 'badge_text' in body) {
      params.push(asText(body.badgeText ?? body.badge_text, 120) || 'Продвигаемый магазин');
      updates.push(`badge_text = $${params.length}`);
    }
    if ('priority' in body) { params.push(asInt(body.priority, 0)); updates.push(`priority = $${params.length}`); }
    if ('isActive' in body || 'is_active' in body) { params.push(asBool(body.isActive ?? body.is_active, true)); updates.push(`is_active = $${params.length}`); }
    if ('startsAt' in body || 'starts_at' in body) {
      const value = asNullableText(body.startsAt ?? body.starts_at, 80);
      if (!isDateLike(value)) return badRequest(res, 'Некорректная дата начала');
      params.push(value); updates.push(`starts_at = $${params.length}`);
    }
    if ('endsAt' in body || 'ends_at' in body) {
      const value = asNullableText(body.endsAt ?? body.ends_at, 80);
      if (!isDateLike(value)) return badRequest(res, 'Некорректная дата окончания');
      params.push(value); updates.push(`ends_at = $${params.length}`);
    }
    if (!updates.length) return badRequest(res, 'Нет полей для обновления');
    updates.push('updated_at = now()');
    const { rows } = await pool.query(
      `UPDATE ad_shop_promotions SET ${updates.join(', ')} WHERE id = $1 RETURNING *`,
      params
    );
    if (!rows.length) return res.status(404).json({ error: 'Продвижение не найдено' });
    res.json({ promotion: rows[0] });
  }));

  adminRouter.delete('/shops/:id', asyncHandler(async (req, res) => {
    const id = asText(req.params.id, 64);
    if (!isUuid(id)) return badRequest(res, 'Некорректный идентификатор');
    const { rowCount } = await pool.query('DELETE FROM ad_shop_promotions WHERE id = $1', [id]);
    if (!rowCount) return res.status(404).json({ error: 'Продвижение не найдено' });
    res.json({ ok: true });
  }));

  adminRouter.get('/stats', asyncHandler(async (req, res) => {
    const from = asNullableText(req.query.from, 40);
    const to = asNullableText(req.query.to, 40);
    const slotId = asNullableText(req.query.slotId ?? req.query.slot_id, 64);
    const campaignId = asNullableText(req.query.campaignId ?? req.query.campaign_id, 64);
    const deviceType = asNullableText(req.query.deviceType ?? req.query.device_type, 20);
    if (!isDateLike(from) || !isDateLike(to)) return badRequest(res, 'Некорректный период статистики');

    const params = [];
    const where = [];
    if (from) { params.push(from); where.push(`e.created_at >= $${params.length}::timestamptz`); }
    if (to) { params.push(to); where.push(`e.created_at <= $${params.length}::timestamptz`); }
    if (slotId) { params.push(slotId); where.push(`e.slot_id = $${params.length}`); }
    if (campaignId && isUuid(campaignId)) { params.push(campaignId); where.push(`e.campaign_id = $${params.length}`); }
    if (deviceType) { params.push(deviceType); where.push(`e.device_type = $${params.length}`); }
    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';

    const totals = await pool.query(
      `SELECT
         COALESCE(SUM(CASE WHEN e.event_type = 'impression' THEN 1 ELSE 0 END), 0)::int AS impressions,
         COALESCE(SUM(CASE WHEN e.event_type = 'click' THEN 1 ELSE 0 END), 0)::int AS clicks
       FROM ad_events e ${whereSql}`,
      params
    );
    const byCampaign = await pool.query(
      `SELECT e.campaign_id AS id, c.name, c.slot_id,
              COALESCE(SUM(CASE WHEN e.event_type = 'impression' THEN 1 ELSE 0 END), 0)::int AS impressions,
              COALESCE(SUM(CASE WHEN e.event_type = 'click' THEN 1 ELSE 0 END), 0)::int AS clicks
       FROM ad_events e
       LEFT JOIN ad_campaigns c ON c.id = e.campaign_id
       ${whereSql}${whereSql ? ' AND' : 'WHERE'} e.campaign_id IS NOT NULL
       GROUP BY e.campaign_id, c.name, c.slot_id
       ORDER BY clicks DESC, impressions DESC
       LIMIT 100`,
      params
    );
    const byDevice = await pool.query(
      `SELECT COALESCE(e.device_type, 'unknown') AS device_type,
              COALESCE(SUM(CASE WHEN e.event_type = 'impression' THEN 1 ELSE 0 END), 0)::int AS impressions,
              COALESCE(SUM(CASE WHEN e.event_type = 'click' THEN 1 ELSE 0 END), 0)::int AS clicks
       FROM ad_events e ${whereSql}
       GROUP BY COALESCE(e.device_type, 'unknown')
       ORDER BY impressions DESC`,
      params
    );
    const bySlot = await pool.query(
      `SELECT COALESCE(e.slot_id, 'unknown') AS slot_id,
              COALESCE(SUM(CASE WHEN e.event_type = 'impression' THEN 1 ELSE 0 END), 0)::int AS impressions,
              COALESCE(SUM(CASE WHEN e.event_type = 'click' THEN 1 ELSE 0 END), 0)::int AS clicks
       FROM ad_events e ${whereSql}
       GROUP BY COALESCE(e.slot_id, 'unknown')
       ORDER BY impressions DESC`,
      params
    );

    const impressions = totals.rows[0]?.impressions ?? 0;
    const clicks = totals.rows[0]?.clicks ?? 0;
    const ctr = impressions > 0 ? Number(((clicks / impressions) * 100).toFixed(2)) : 0;

    res.json({
      totals: { impressions, clicks, ctr },
      byCampaign: byCampaign.rows.map((r) => ({
        ...r,
        ctr: r.impressions > 0 ? Number(((r.clicks / r.impressions) * 100).toFixed(2)) : 0,
      })),
      byDevice: byDevice.rows,
      bySlot: bySlot.rows,
    });
  }));

  // -------- Демо-наполнение для проверки вёрстки --------
  // Данные живут только в модуле, не в ядре. Повторный вызов ничего не
  // дублирует: кампании определяются по фиксированному названию.

  const DEMO_PREFIX = 'Демо: ';
  const DEMO_CAMPAIGNS = [
    {
      slot_id: 'hero', name: 'Демо: Осенний шопинг', type: 'banner',
      title: 'Осенний шопинг без лишних хлопот',
      description: 'Тысячи проверенных объявлений рядом с вами — найдите своё за пару минут.',
      cta_text: 'Смотреть объявления', target_url: '/search',
      image_url: 'https://images.unsplash.com/photo-1441986300917-64674bd600d8?auto=format&fit=crop&w=1400&q=80',
      mobile_image_url: 'https://images.unsplash.com/photo-1441986300917-64674bd600d8?auto=format&fit=crop&w=800&q=80',
      priority: 10, auto_rotate: true, rotation_interval_ms: 6000,
    },
    {
      slot_id: 'hero', name: 'Демо: Техника дня', type: 'image',
      title: 'Техника, которая радует каждый день',
      description: 'Смартфоны, ноутбуки и аудио от проверенных продавцов.',
      cta_text: 'Выбрать технику', target_url: '/search?q=техника',
      image_url: 'https://images.unsplash.com/photo-1498049794561-7780e7231661?auto=format&fit=crop&w=1400&q=80',
      mobile_image_url: 'https://images.unsplash.com/photo-1498049794561-7780e7231661?auto=format&fit=crop&w=800&q=80',
      priority: 9, auto_rotate: true, rotation_interval_ms: 6000,
    },
    {
      slot_id: 'home_after_categories', name: 'Демо: Мода и стиль', type: 'banner',
      title: 'Обновите гардероб',
      description: 'Вещи, которые хочется носить. Выгодные предложения от местных магазинов.',
      cta_text: 'Смотреть моду', target_url: '/search?q=одежда',
      image_url: 'https://images.unsplash.com/photo-1483985988355-763728e1935b?auto=format&fit=crop&w=1200&q=80',
      priority: 8,
    },
    {
      slot_id: 'category_page', name: 'Демо: Всё для дома', type: 'banner',
      title: 'Дом, в котором приятно жить',
      description: 'Мебель, декор и техника для вашего пространства.',
      cta_text: 'Найти для дома', target_url: '/search?q=дом',
      image_url: 'https://images.unsplash.com/photo-1555041469-a586c61ea9bc?auto=format&fit=crop&w=1200&q=80',
      priority: 7,
    },
    {
      slot_id: 'listing_page', name: 'Демо: Фото и видео', type: 'image',
      title: 'Запечатлейте важное',
      description: 'Камеры и аксессуары с доставкой по всей стране.',
      cta_text: 'Выбрать камеру', target_url: '/search?q=камера',
      image_url: 'https://images.unsplash.com/photo-1526170375885-4d8ecf77b99f?auto=format&fit=crop&w=1000&q=80',
      priority: 6,
    },
    {
      slot_id: 'search_results', name: 'Демо: Часы и аксессуары', type: 'banner',
      title: 'Время выглядеть уверенно',
      description: 'Часы, которые подходят именно вам.',
      cta_text: 'Смотреть часы', target_url: '/search?q=часы',
      image_url: 'https://images.unsplash.com/photo-1523275335684-37898b6baf30?auto=format&fit=crop&w=1200&q=80',
      priority: 5,
    },
  ];

  const DEMO_POPUP = {
    name: 'Демо: Специальное предложение',
    title: 'Скидка на первый заказ',
    body: 'Загляните в раздел объявлений — сегодня там особенно много интересного.',
    cta_text: 'Посмотреть', target_url: '/search',
    image_url: 'https://images.unsplash.com/photo-1529139574466-a303027c1d8b?auto=format&fit=crop&w=400&q=80',
    delay_seconds: 8, visible_seconds: 12,
  };

  adminRouter.post('/demo/seed', asyncHandler(async (req, res) => {
    const created = [];
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      for (const c of DEMO_CAMPAIGNS) {
        const exists = await client.query(
          'SELECT 1 FROM ad_campaigns WHERE name = $1 LIMIT 1', [c.name]
        );
        if (exists.rows.length) continue;
        const { rows } = await client.query(
          `INSERT INTO ad_campaigns (
             slot_id, name, type, status, title, description, cta_text, target_url,
             image_url, mobile_image_url, priority, sort_order, is_active,
             auto_rotate, rotation_interval_ms, devices, created_by
           ) VALUES ($1,$2,$3,'active',$4,$5,$6,$7,$8,$9,$10,0,true,$11,$12,
             '["desktop","tablet","mobile"]'::jsonb, $13)
           RETURNING id, name, slot_id`,
          [
            c.slot_id, c.name, c.type, c.title, c.description, c.cta_text, c.target_url,
            c.image_url, c.mobile_image_url ?? null, c.priority,
            c.auto_rotate === true, c.rotation_interval_ms ?? 5000,
            req.user?.id ?? null,
          ]
        );
        created.push(rows[0]);
      }

      const popupExists = await client.query(
        'SELECT 1 FROM ad_popups WHERE name = $1 LIMIT 1', [DEMO_POPUP.name]
      );
      let popup = null;
      if (!popupExists.rows.length) {
        const { rows } = await client.query(
          `INSERT INTO ad_popups (
             name, title, body, cta_text, target_url, image_url, is_active,
             priority, delay_seconds, visible_seconds, logic, conditions,
             frequency, devices, created_by
           ) VALUES ($1,$2,$3,$4,$5,$6,true,0,$7,$8,'AND',
             '{}'::jsonb,'{"oncePerSession":true}'::jsonb,
             '["desktop","tablet","mobile"]'::jsonb,$9)
           RETURNING id, name`,
          [
            DEMO_POPUP.name, DEMO_POPUP.title, DEMO_POPUP.body,
            DEMO_POPUP.cta_text, DEMO_POPUP.target_url, DEMO_POPUP.image_url,
            DEMO_POPUP.delay_seconds, DEMO_POPUP.visible_seconds,
            req.user?.id ?? null,
          ]
        );
        popup = rows[0];
      }
      await client.query('COMMIT');
      res.json({ ok: true, created, popup, message: 'Демо-реклама добавлена' });
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }));

  adminRouter.delete('/demo/seed', asyncHandler(async (_req, res) => {
    const { rowCount: campaigns } = await pool.query(
      'DELETE FROM ad_campaigns WHERE name LIKE $1', [DEMO_PREFIX + '%']
    );
    const { rowCount: popups } = await pool.query(
      'DELETE FROM ad_popups WHERE name LIKE $1', [DEMO_PREFIX + '%']
    );
    res.json({ ok: true, deletedCampaigns: campaigns, deletedPopups: popups });
  }));

  return {
    apiMounts: [
      ['/ads', publicRouter],
      ['/ads/admin', adminRouter],
    ],
  };
}
