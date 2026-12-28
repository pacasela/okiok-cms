import express from 'express';
import pool from '../db.js';
import { auth, asyncHandler } from '../auth.js';
import { gigaChat, gigaEnabled } from '../gigachat.js';

/**
 * Пользовательские ИИ-функции OkiOk:
 *   POST /api/ai/listing-text     — улучшить название и описание объявления;
 *   POST /api/ai/suggest-category — рекомендовать категорию по тексту.
 *
 * Ключи GigaChat живут только в server/.env. При недоступности ИИ
 * подсказка категорий деградирует до ключевых слов, а не отдаёт 500.
 */
const router = express.Router();

/* ------------------------------ лимиты ------------------------------ */
const HOUR = 60 * 60 * 1000;
const buckets = new Map(); // `${userId}:${kind}` -> timestamp[]
function allow(userId, kind, limit) {
  const key = `${userId}:${kind}`;
  const now = Date.now();
  const stamps = (buckets.get(key) ?? []).filter((t) => now - t < HOUR);
  if (stamps.length >= limit) return false;
  stamps.push(now);
  buckets.set(key, stamps);
  return true;
}

/** Достаёт JSON-объект из ответа модели (может прийти в markdown-блоке). */
function extractJsonObject(raw) {
  const cleaned = String(raw || '').replace(/```(?:json)?/g, '').trim();
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    return JSON.parse(cleaned.slice(start, end + 1));
  } catch {
    return null;
  }
}

/* -------------------------- текст объявления ------------------------ */

router.post(
  '/listing-text',
  auth,
  asyncHandler(async (req, res) => {
    if (!gigaEnabled()) return res.status(503).json({ error: 'ИИ пока не подключён' });
    if (!allow(req.user.id, 'listing-text', 10)) {
      return res.status(429).json({ error: 'Лимит ИИ-запросов исчерпан, попробуйте позже' });
    }
    const b = req.body || {};
    const title = String(b.title || '').trim().slice(0, 100);
    const description = String(b.description || '').trim().slice(0, 1500);
    const categoryName = String(b.categoryName || '').trim().slice(0, 120);
    if (title.length < 3 && description.length < 3) {
      return res.status(400).json({ error: 'Введите название или описание' });
    }

    try {
      const answer = await gigaChat(
        [
          {
            role: 'system',
            content: `Ты помогаешь продавцу на доске объявлений OkiOk написать текст объявления.
Верни СТРОГО JSON без markdown: {"title":"...","description":"..."}.
title: до 90 символов, конкретный товар или услуга, без цены и без слова «продам».
description: 3-6 предложений по-русски: что это, состояние, ключевые характеристики, условия.
Не выдумывай характеристики, которых нет во входных данных — если их нет, пиши нейтрально.
Не упоминай ИИ и OkiOk.`,
          },
          {
            role: 'user',
            content: `Название: ${title || '(нет)'}
Описание: ${description || '(нет)'}${categoryName ? `\nКатегория: ${categoryName}` : ''}

Улучши и дополни текст объявления.`,
          },
        ],
        { temperature: 0.6, maxTokens: 600 }
      );

      const parsed = extractJsonObject(answer);
      const nextTitle = typeof parsed?.title === 'string' && parsed.title.trim()
        ? parsed.title.trim().slice(0, 100)
        : title;
      const nextDescription = typeof parsed?.description === 'string' && parsed.description.trim()
        ? parsed.description.trim()
        : String(answer || '').trim();
      res.json({ title: nextTitle, description: nextDescription });
    } catch (err) {
      console.error('[ai] listing-text:', err.message);
      res.status(502).json({ error: 'ИИ не ответил, попробуйте позже' });
    }
  })
);

/* ------------------------- подсказка категории --------------------- */

const STOP_WORDS = new Set([
  'для', 'или', 'и', 'в', 'на', 'с', 'по', 'из', 'от', 'до', 'не', 'что',
  'как', 'это', 'продам', 'продаю', 'куплю', 'купить', 'новый', 'новая', 'б/у',
]);

function tokens(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/ё/g, 'е')
    .split(/[^a-zа-я0-9+]+/)
    .filter((w) => w.length >= 3 && !STOP_WORDS.has(w));
}

/** Простой ключевой матчинг по названиям категорий (fallback и подсказка для модели). */
function keywordCandidates(all, text, limit = 6) {
  const words = tokens(text);
  if (!words.length) return [];
  const byId = new Map(all.map((c) => [c.id, c]));
  const scored = [];
  for (const c of all) {
    const name = c.name.toLowerCase().replace(/ё/g, 'е');
    let score = 0;
    for (const w of words) if (name.includes(w)) score += w.length >= 6 ? 2 : 1;
    if (!score) continue;
    // Глубина как небольшой бонус: конкретная подкатегория полезнее корня.
    let depth = 0;
    for (let p = c.parent_id; p && byId.has(p); p = byId.get(p).parent_id) depth++;
    scored.push({ category: c, score: score + depth * 0.3 });
  }
  return scored.sort((a, b) => b.score - a.score).slice(0, limit).map((s) => s.category);
}

/** Цепочка от корня до категории. */
function chainFor(category, byId) {
  const chain = [];
  for (let c = category; c; c = c.parent_id ? byId.get(c.parent_id) : null) chain.unshift(c);
  return chain;
}

router.post(
  '/suggest-category',
  auth,
  asyncHandler(async (req, res) => {
    const b = req.body || {};
    const title = String(b.title || '').trim().slice(0, 200);
    const description = String(b.description || '').trim().slice(0, 1200);
    const text = `${title} ${description}`.trim();
    if (text.length < 3) return res.json({ suggestions: [] });
    if (!allow(req.user.id, 'suggest-category', 20)) {
      return res.status(429).json({ error: 'Лимит ИИ-запросов исчерпан, попробуйте позже' });
    }

    const { rows: all } = await pool.query(
      `SELECT id, name, slug, parent_id FROM categories WHERE is_active = true ORDER BY sort_order`
    );
    const byId = new Map(all.map((c) => [c.id, c]));
    const bySlug = new Map(all.map((c) => [c.slug, c]));
    const roots = all.filter((c) => !c.parent_id);
    const childrenOf = (id) => all.filter((c) => c.parent_id === id);

    const toSuggestion = (category, confidence, reason) => ({
      categoryId: category.id,
      path: chainFor(category, byId).map((p) => ({ id: p.id, name: p.name, slug: p.slug })),
      confidence,
      reason,
    });

    const keyword = keywordCandidates(all, text);
    const keywordSuggestions = keyword.map((c) => toSuggestion(c, 0.3, 'по ключевым словам'));

    if (!gigaEnabled()) {
      return res.json({ suggestions: keywordSuggestions.slice(0, 3) });
    }

    // Компактное дерево двух уровней для промпта.
    const tree = roots
      .map((r) => {
        const kids = childrenOf(r.id).map((k) => `${k.name} [${k.slug}]`).join(', ');
        return `${r.name} [${r.slug}]${kids ? ` → ${kids}` : ''}`;
      })
      .join('\n');

    const hint = keyword.length
      ? `\nВозможные варианты по ключевым словам: ${keyword.map((c) => c.name).join(', ')}.`
      : '';

    try {
      const answer = await gigaChat(
        [
          {
            role: 'system',
            content: `Ты классифицируешь объявления доски OkiOk по разделам.
Ниже дерево разделов (первый уровень и его подразделы), формат «Название [slug] → …».
Выбери наиболее подходящий раздел для объявления.
Верни СТРОГО JSON без markdown: {"path":["<slug первого уровня>","<slug подраздела>"],"confidence":0.0,"reason":"кратко по-русски"}.
Используй только slug из списка. Если не уверен, ставь confidence ниже 0.5. path может содержать один элемент, если подходящего подраздела нет.

${tree}`,
          },
          {
            role: 'user',
            content: `Название: ${title || '(нет)'}\nОписание: ${description || '(нет)'}${hint}`,
          },
        ],
        { temperature: 0.2, maxTokens: 200 }
      );

      const parsed = extractJsonObject(answer);
      const rawPath = Array.isArray(parsed?.path) ? parsed.path.map(String) : [];
      const picked = rawPath.length ? bySlug.get(rawPath[rawPath.length - 1]) : null;
      if (!picked) return res.json({ suggestions: keywordSuggestions.slice(0, 3) });

      const confidence = Math.max(0, Math.min(1, Number(parsed?.confidence ?? 0.5)));
      const reason = typeof parsed?.reason === 'string' ? parsed.reason.slice(0, 200) : '';
      res.json({
        suggestions: [toSuggestion(picked, confidence, reason), ...keywordSuggestions].slice(0, 4),
      });
    } catch (err) {
      console.error('[ai] suggest-category:', err.message);
      res.json({ suggestions: keywordSuggestions.slice(0, 3) });
    }
  })
);

export default router;
