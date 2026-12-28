import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import { Check, Loader2, Pencil, Reply, Send, Smile, Store, Trash2, X } from 'lucide-react';
import { useAuth } from '@/lib/auth';
import {
  getStoryReplies,
  sendStoryReply,
  updateStoryReply,
  deleteStoryReply,
  type StoryReply,
} from '@/lib/api';
import { navigate } from '@/lib/router';
import { cn, getErrorMessage } from '@/lib/utils';
import { toast } from '@/components/Toast';
import { ReportButton } from '@/components/ReportButton';
import type { ShopFeedItem } from '@/lib/types';

interface ShopCommentsSheetProps {
  item: ShopFeedItem;
  onClose: () => void;
  /** Обновить счётчик комментариев на слайде. */
  onCountChange: (count: number) => void;
}

/** Наборы эмодзи для пикера (без внешних зависимостей). */
const EMOJI_GROUPS: { key: string; icon: string; emojis: string[] }[] = [
  {
    key: 'smile',
    icon: '😀',
    emojis: [
      '😀', '😃', '😄', '😁', '😆', '😅', '😂', '🤣', '🙂', '🙃', '😉', '😊', '😇', '🥰', '😍', '🤩',
      '😘', '😗', '😚', '😙', '🥲', '😋', '😛', '😜', '🤪', '😝', '🤑', '🤗', '🤭', '🤫', '🤔', '🤐',
      '🤨', '😐', '😑', '😶', '😏', '😒', '🙄', '😬', '🤥', '😌', '😔', '😪', '🤤', '😴', '😷', '🤒',
      '🤕', '🤢', '🤮', '🥵', '🥶', '😵', '🤯', '🤠', '🥳', '🥸', '😎', '🤓', '🧐', '😕', '😟', '🙁',
      '😮', '😯', '😲', '😳', '🥺', '😦', '😧', '😨', '😰', '😥', '😢', '😭', '😱', '😖', '😣', '😞',
      '😓', '😩', '😫', '🥱', '😤', '😡', '😠', '🤬', '😈', '👿', '💀', '💩', '🤡', '👻', '👽', '🤖',
    ],
  },
  {
    key: 'gesture',
    icon: '👍',
    emojis: [
      '👍', '👎', '👌', '🤌', '✌️', '🤞', '🤟', '🤘', '🤙', '👈', '👉', '👆', '👇', '☝️', '👋', '🤚',
      '🖐️', '✋', '🖖', '👏', '🙌', '🤲', '🤝', '🙏', '💪', '🦾', '✍️', '💅', '🤳', '💋', '👀', '👁️',
      '🧠', '❤️', '🧡', '💛', '💚', '💙', '💜', '🖤', '🤍', '🤎', '💔', '❣️', '💕', '💞', '💓', '💗',
      '💖', '💘', '💝', '💯', '🔥', '✨', '⭐', '🌟', '💫', '⚡', '💥', '💢', '💤', '💨', '🎉', '🎊',
      '🎁', '🏆', '🥇', '🎯', '✅', '❌', '⚠️', '❓', '❗', '💬', '💭',
    ],
  },
  {
    key: 'shopping',
    icon: '🛍️',
    emojis: [
      '🛍️', '🛒', '💳', '💵', '💸', '💰', '🪙', '🏷️', '📦', '🚚', '🛵', '🚗', '🏪', '🏬', '🏠', '🏢',
      '🔑', '🔧', '🔨', '🪛', '🔩', '⚙️', '🧰', '🧲', '🔌', '💡', '🔋', '📱', '💻', '⌚', '🎧', '📷',
      '🎮', '👕', '👖', '👗', '👔', '👠', '👟', '🧥', '👜', '🎒', '💄', '💍', '🧴', '🧸', '🪑', '🛋️',
      '🛏️', '🚿', '🪞', '🖼️', '🕯️', '🍀', '🌸', '🌹', '🌻', '🌞', '🌙', '⏰', '📅',
    ],
  },
  {
    key: 'food',
    icon: '🍕',
    emojis: [
      '🍕', '🍔', '🍟', '🌭', '🥪', '🌮', '🌯', '🥗', '🍿', '🥐', '🥖', '🍞', '🧇', '🥞', '🍳', '🥓',
      '🍗', '🍖', '🍣', '🍱', '🍜', '🍝', '🍤', '🍚', '🍩', '🍪', '🎂', '🍰', '🧁', '🍫', '🍬', '🍭',
      '🍮', '🍦', '🍧', '☕', '🍵', '🧋', '🥤', '🧃', '🍺', '🍷', '🥂', '🍾',
    ],
  },
];

function EmojiPicker({ onPick, onClose }: { onPick: (emoji: string) => void; onClose: () => void }) {
  const [group, setGroup] = useState(0);
  return (
    <div
      className="absolute inset-x-3 bottom-full z-10 mb-2 overflow-hidden rounded-2xl border border-white/10 bg-ink-900/98 shadow-2xl backdrop-blur-xl"
      role="dialog"
      aria-label="Выбор эмодзи"
    >
      <div className="flex items-center gap-1 border-b border-white/10 px-2 py-1.5">
        {EMOJI_GROUPS.map((g, idx) => (
          <button
            key={g.key}
            type="button"
            onClick={() => setGroup(idx)}
            aria-label={`Категория эмодзи ${idx + 1}`}
            aria-pressed={group === idx}
            className={cn(
              'flex h-8 w-9 items-center justify-center rounded-lg text-base transition-colors',
              group === idx ? 'bg-white/12' : 'opacity-60 hover:bg-white/5 hover:opacity-100'
            )}
          >
            {g.icon}
          </button>
        ))}
        <span className="flex-1" />
        <button
          type="button"
          onClick={onClose}
          aria-label="Закрыть выбор эмодзи"
          className="flex h-8 w-8 items-center justify-center rounded-lg text-cream-100/55 hover:bg-white/10 hover:text-cream-50"
        >
          <X size={15} />
        </button>
      </div>
      <div className="grid max-h-[176px] grid-cols-8 gap-0.5 overflow-y-auto overscroll-contain p-1.5">
        {EMOJI_GROUPS[group].emojis.map((emoji, i) => (
          <button
            key={`${emoji}-${i}`}
            type="button"
            onClick={() => onPick(emoji)}
            className="flex h-9 w-full items-center justify-center rounded-lg text-xl leading-none transition-colors hover:bg-white/10 active:scale-90"
          >
            {emoji}
          </button>
        ))}
      </div>
    </div>
  );
}

/**
 * Шторка комментариев шопса: ветки «комментарий → ответы» (1 уровень),
 * ответы, редактирование и удаление своих сообщений (удаление корневого
 * комментария каскадом убирает ответы), жалоба на чужой комментарий и
 * эмодзи-пикер в поле ввода.
 */
export function ShopCommentsSheet({ item, onClose, onCountChange }: ShopCommentsSheetProps) {
  const { user } = useAuth();
  const [replies, setReplies] = useState<StoryReply[]>([]);
  const [loading, setLoading] = useState(true);
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editText, setEditText] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  // Ответ на комментарий: id корневого комментария ветки + имя адресата.
  const [replyTo, setReplyTo] = useState<{ id: string; name: string; company: boolean } | null>(null);
  const [emojiFor, setEmojiFor] = useState<'main' | string | null>(null);
  // Комментировать от лица магазина может владелец/модератор компании.
  const [asCompany, setAsCompany] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const editInputRef = useRef<HTMLInputElement>(null);

  const type = item.kind === 'user' ? 'user' : 'company';
  const canRepresentCompany = type === 'company' && !!item.owner.can_comment_as_company;

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setReplies([]);
    setText('');
    setEditingId(null);
    setReplyTo(null);
    setEmojiFor(null);
    setAsCompany(false);
    getStoryReplies(type, item.id)
      .then((data) => {
        if (!cancelled) setReplies(data ?? []);
      })
      .catch(() => {
        if (!cancelled) setReplies([]);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [type, item.id]);

  // Группировка в ветки: корневые — по времени, ответы — под своим корнем.
  const { roots, childrenByParent } = useMemo(() => {
    const byCreated = (a: StoryReply, b: StoryReply) =>
      new Date(a.created_at || 0).getTime() - new Date(b.created_at || 0).getTime();
    const rootList: StoryReply[] = [];
    const children = new Map<string, StoryReply[]>();
    for (const r of replies) {
      if (r.parent_id) {
        const arr = children.get(r.parent_id);
        if (arr) arr.push(r);
        else children.set(r.parent_id, [r]);
      } else {
        rootList.push(r);
      }
    }
    rootList.sort(byCreated);
    children.forEach((arr) => arr.sort(byCreated));
    return { roots: rootList, childrenByParent: children };
  }, [replies]);

  const total = Math.max(item.replies_count, replies.length);

  const insertEmoji = useCallback(
    (emoji: string) => {
      const el = inputRef.current;
      const start = el?.selectionStart ?? text.length;
      const end = el?.selectionEnd ?? text.length;
      const next = (text.slice(0, start) + emoji + text.slice(end)).slice(0, 2000);
      setText(next);
      requestAnimationFrame(() => {
        el?.focus();
        const pos = Math.min(start + emoji.length, next.length);
        try {
          el?.setSelectionRange(pos, pos);
        } catch {
          /* input не в фокусе */
        }
      });
    },
    [text]
  );

  const insertEditEmoji = useCallback(
    (emoji: string) => {
      const el = editInputRef.current;
      const start = el?.selectionStart ?? editText.length;
      const end = el?.selectionEnd ?? editText.length;
      const next = (editText.slice(0, start) + emoji + editText.slice(end)).slice(0, 2000);
      setEditText(next);
      requestAnimationFrame(() => {
        el?.focus();
        const pos = Math.min(start + emoji.length, next.length);
        try {
          el?.setSelectionRange(pos, pos);
        } catch {
          /* input не в фокусе */
        }
      });
    },
    [editText]
  );

  const send = useCallback(async () => {
    const msg = text.trim();
    if (!user || !msg || sending) return;
    setSending(true);
    const fromCompany = asCompany && canRepresentCompany;
    try {
      const parentId = replyTo?.id ?? null;
      const res = await sendStoryReply(type, item.id, msg, parentId, fromCompany);
      const created = res.reply;
      const optimistic: StoryReply = {
        ...created,
        parent_id: created.parent_id ?? parentId,
        user_name: created.user_name || user.name || 'Вы',
        avatar: created.avatar || user.business_logo || '',
        reply_to_name: created.reply_to_name ?? (replyTo ? replyTo.name : null),
        ...(fromCompany
          ? {
              company_id: item.owner.id,
              company_name: item.owner.name,
              company_slug: item.owner.slug,
              company_logo: item.owner.avatar,
            }
          : {}),
      };
      setReplies((prev) => [...prev, optimistic]);
      setText('');
      setReplyTo(null);
      setEmojiFor(null);
      onCountChange(total + 1);
    } catch (e) {
      toast.error(getErrorMessage(e, 'Не удалось отправить комментарий'));
    } finally {
      setSending(false);
    }
  }, [user, text, sending, type, item.id, item.owner, replyTo, asCompany, canRepresentCompany, onCountChange, total]);

  const startReply = useCallback(
    (r: StoryReply) => {
      if (!user) {
        navigate('/signin');
        return;
      }
      // Вложенность 1 уровень: ответ на ответ уходит в корень ветки
      // (parent_id), но подпись «Ответ пользователю …» и «в ответ …»
      // показывают автора комментария, на который нажали «Ответить».
      setReplyTo({
        id: r.parent_id ?? r.id,
        name: (r.company_id ? r.company_name : r.user_name) || 'Пользователь',
        company: !!r.company_id,
      });
      setEditingId(null);
      setEmojiFor(null);
      requestAnimationFrame(() => inputRef.current?.focus());
    },
    [user]
  );

  const startEdit = useCallback((r: StoryReply) => {
    setEditingId(r.id);
    setEditText(r.message);
    setEmojiFor(null);
    setReplyTo(null);
  }, []);

  const saveEdit = useCallback(
    async (id: string) => {
      if (!editText.trim() || savingEdit) return;
      setSavingEdit(true);
      try {
        const updated = await updateStoryReply(type, item.id, id, editText.trim());
        setReplies((prev) => prev.map((r) => (r.id === id ? { ...r, ...updated } : r)));
        setEditingId(null);
        setEditText('');
        setEmojiFor(null);
      } catch (e) {
        toast.error(getErrorMessage(e, 'Не удалось изменить комментарий'));
      } finally {
        setSavingEdit(false);
      }
    },
    [editText, savingEdit, type, item.id]
  );

  const remove = useCallback(
    async (r: StoryReply) => {
      if (deletingId) return;
      const kids = childrenByParent.get(r.id)?.length ?? 0;
      const question =
        kids > 0
          ? `Удалить комментарий? Ответы на него (${kids}) тоже будут удалены.`
          : 'Удалить комментарий?';
      if (!window.confirm(question)) return;
      setDeletingId(r.id);
      try {
        const res = await deleteStoryReply(type, item.id, r.id);
        setReplies((prev) => prev.filter((x) => x.id !== r.id && x.parent_id !== r.id));
        if (editingId === r.id) {
          setEditingId(null);
          setEditText('');
        }
        if (replyTo?.id === r.id) setReplyTo(null);
        onCountChange(Math.max(0, total - res.deleted));
        if (res.deleted > 0) toast.success('Комментарий удалён');
      } catch (e) {
        toast.error(getErrorMessage(e, 'Не удалось удалить комментарий'));
      } finally {
        setDeletingId(null);
      }
    },
    [deletingId, childrenByParent, type, item.id, editingId, replyTo, onCountChange, total]
  );

  const renderReply = (r: StoryReply, nested: boolean) => {
    const mine = r.user_id === user?.id;
    const asShop = !!r.company_id;
    const displayName = asShop ? r.company_name || 'Магазин' : r.user_name || 'Пользователь';
    const avatar = asShop ? r.company_logo || '' : r.avatar;
    const editing = editingId === r.id;
    const emojiOpen = emojiFor === r.id;
    return (
      <div key={r.id} className="flex items-start gap-2.5">
        <div
          className={cn(
            'flex shrink-0 items-center justify-center overflow-hidden rounded-full bg-ink-800',
            nested ? 'h-7 w-7' : 'h-8 w-8'
          )}
        >
          {avatar ? (
            <img src={avatar} alt="" className="h-full w-full rounded-full object-cover" />
          ) : (
            <span className={cn('font-semibold text-gold-400', nested ? 'text-[11px]' : 'text-xs')}>
              {(displayName ?? '?')[0]}
            </span>
          )}
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
            <span className="truncate text-xs font-semibold text-cream-100/80">
              {displayName}
            </span>
            {asShop ? (
              <span className="flex items-center gap-0.5 rounded bg-gold-400/15 px-1.5 py-px text-[10px] font-medium text-gold-300">
                <Store size={10} /> Магазин
              </span>
            ) : mine && (
              <span className="rounded bg-gold-400/15 px-1.5 py-px text-[10px] font-medium text-gold-300">
                Вы
              </span>
            )}
            {nested && r.reply_to_name && (
              <span className="truncate text-[11px] text-cream-100/40">
                в ответ {r.reply_to_name}
              </span>
            )}
          </div>

          {editing ? (
            <div className="relative mt-1">
              {emojiOpen && <EmojiPicker onPick={insertEditEmoji} onClose={() => setEmojiFor(null)} />}
              <div className="flex items-center gap-1">
                <input
                  ref={editInputRef}
                  value={editText}
                  onChange={(e) => setEditText(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault();
                      void saveEdit(r.id);
                    }
                  }}
                  className="input h-9 flex-1"
                  maxLength={2000}
                  autoFocus
                  aria-label="Редактировать комментарий"
                />
                <button
                  type="button"
                  onClick={() => setEmojiFor(emojiOpen ? null : r.id)}
                  aria-label="Эмодзи"
                  aria-expanded={emojiOpen}
                  className={cn(
                    'flex h-8 w-8 items-center justify-center rounded-full text-cream-100/55 hover:bg-white/10 hover:text-gold-300',
                    emojiOpen && 'bg-white/10 text-gold-300'
                  )}
                >
                  <Smile size={16} />
                </button>
                <button
                  type="button"
                  onClick={() => void saveEdit(r.id)}
                  disabled={savingEdit || !editText.trim()}
                  aria-label="Сохранить"
                  className="flex h-8 w-8 items-center justify-center rounded-full text-gold-400 hover:bg-white/10 disabled:opacity-40"
                >
                  {savingEdit ? <Loader2 size={15} className="animate-spin" /> : <Check size={16} />}
                </button>
                <button
                  type="button"
                  onClick={() => { setEditingId(null); setEditText(''); setEmojiFor(null); }}
                  aria-label="Отмена"
                  className="flex h-8 w-8 items-center justify-center rounded-full text-cream-100/50 hover:bg-white/10"
                >
                  <X size={16} />
                </button>
              </div>
            </div>
          ) : (
            <>
              <p className="whitespace-pre-line break-words text-sm leading-snug text-cream-100/90">
                {r.message}
              </p>
              <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1">
                {user && (
                  <button
                    type="button"
                    onClick={() => startReply(r)}
                    className="flex items-center gap-1 rounded text-[11px] font-medium text-cream-100/45 transition-colors hover:text-gold-300"
                  >
                    <Reply size={12} /> Ответить
                  </button>
                )}
                {mine && (
                  <>
                    <button
                      type="button"
                      onClick={() => startEdit(r)}
                      className="flex items-center gap-1 rounded text-[11px] font-medium text-cream-100/45 transition-colors hover:text-gold-300"
                    >
                      <Pencil size={12} /> Изменить
                    </button>
                    <button
                      type="button"
                      onClick={() => void remove(r)}
                      disabled={deletingId === r.id}
                      className="flex items-center gap-1 rounded text-[11px] font-medium text-cream-100/45 transition-colors hover:text-coral-400 disabled:opacity-40"
                    >
                      {deletingId === r.id ? (
                        <Loader2 size={12} className="animate-spin" />
                      ) : (
                        <Trash2 size={12} />
                      )}
                      Удалить
                    </button>
                  </>
                )}
                {user && !mine && (
                  <ReportButton
                    targetType="story_reply"
                    targetId={r.id}
                    label="Пожаловаться на комментарий"
                    variant="icon"
                    className="!h-6 !w-6 -my-1 text-cream-100/35 hover:text-coral-400"
                  />
                )}
              </div>
            </>
          )}
        </div>
      </div>
    );
  };

  return (
    <motion.div
      initial={{ y: '100%' }}
      animate={{ y: 0 }}
      exit={{ y: '100%' }}
      transition={{ type: 'spring', damping: 30, stiffness: 320 }}
      className="absolute inset-x-0 bottom-0 z-50 flex max-h-[80%] flex-col rounded-t-3xl border-t border-white/10 bg-ink-950/95 pb-[max(0.75rem,env(safe-area-inset-bottom))] backdrop-blur-xl"
      role="dialog"
      aria-modal="true"
      aria-label="Комментарии"
    >
      <div className="mx-auto mt-2 h-1 w-10 shrink-0 rounded-full bg-white/25" />
      <div className="flex shrink-0 items-center justify-between px-4 pb-2 pt-2">
        <span className="text-sm font-semibold text-cream-50">
          Комментарии <span className="text-cream-100/50">{total}</span>
        </span>
        <button
          type="button"
          onClick={onClose}
          aria-label="Закрыть комментарии"
          className="flex h-8 w-8 items-center justify-center rounded-full text-cream-100/70 hover:bg-white/10 hover:text-cream-50"
        >
          <X size={18} />
        </button>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-2">
        {loading ? (
          <div className="flex items-center justify-center py-8 text-cream-100/50">
            <Loader2 size={20} className="animate-spin" />
          </div>
        ) : roots.length === 0 ? (
          <div className="py-10 text-center">
            <p className="text-sm text-cream-100/60">Пока нет комментариев</p>
            <p className="mt-1 text-xs text-cream-100/35">Спросите продавца о товаре — он ответит здесь</p>
          </div>
        ) : (
          <div className="space-y-4">
            {roots.map((root) => {
              const kids = childrenByParent.get(root.id) ?? [];
              return (
                <div key={root.id}>
                  {renderReply(root, false)}
                  {kids.length > 0 && (
                    <div className="ml-4 mt-3 space-y-3 border-l-2 border-white/10 pl-3">
                      {kids.map((child) => renderReply(child, true))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      <div className="relative shrink-0 border-t border-white/10 px-4 pt-2.5">
        {user ? (
          <>
            {replyTo && (
              <div className="mb-2 flex items-center justify-between gap-2 rounded-full bg-white/[0.07] px-3 py-1.5 text-[11px] text-cream-100/70">
                <span className="truncate">
                  Ответ {replyTo.company ? 'магазину' : 'пользователю'}{' '}
                  <span className="font-semibold text-cream-50">{replyTo.name}</span>
                </span>
                <button
                  type="button"
                  onClick={() => setReplyTo(null)}
                  aria-label="Отменить ответ"
                  className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-cream-100/55 hover:bg-white/10 hover:text-cream-50"
                >
                  <X size={12} />
                </button>
              </div>
            )}
            {canRepresentCompany && (
              <button
                type="button"
                onClick={() => setAsCompany((v) => !v)}
                aria-pressed={asCompany}
                className={cn(
                  'mb-2 flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors',
                  asCompany
                    ? 'border-gold-400/60 bg-gold-400/15 text-gold-200'
                    : 'border-white/10 bg-white/[0.05] text-cream-100/60 hover:bg-white/10'
                )}
              >
                <span className="flex h-4 w-4 shrink-0 items-center justify-center overflow-hidden rounded-full bg-ink-800">
                  {item.owner.avatar ? (
                    <img src={item.owner.avatar} alt="" className="h-full w-full rounded-full object-cover" />
                  ) : (
                    <Store size={10} />
                  )}
                </span>
                От имени компании
                <span
                  className={cn(
                    'ml-0.5 flex h-3.5 w-6 items-center rounded-full px-0.5 transition-colors',
                    asCompany ? 'bg-gold-400' : 'bg-white/20'
                  )}
                >
                  <span
                    className={cn(
                      'h-2.5 w-2.5 rounded-full bg-ink-950 transition-transform',
                      asCompany && 'translate-x-2.5'
                    )}
                  />
                </span>
              </button>
            )}
            {emojiFor === 'main' && (
              <EmojiPicker onPick={insertEmoji} onClose={() => setEmojiFor(null)} />
            )}
            <div className="flex items-center gap-1.5">
              <div className="flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded-full bg-gold-400/20 text-xs font-semibold text-gold-300">
                {asCompany && item.owner.avatar ? (
                  <img src={item.owner.avatar} alt="" className="h-full w-full rounded-full object-cover" />
                ) : (
                  (user.name ?? 'Я')[0]
                )}
              </div>
              <input
                ref={inputRef}
                value={text}
                onChange={(e) => setText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    void send();
                  }
                }}
                placeholder={
                  asCompany
                    ? 'Ответить от имени компании…'
                    : replyTo
                      ? `Ответить ${replyTo.name}…`
                      : 'Добавить комментарий…'
                }
                maxLength={2000}
                aria-label="Текст комментария"
                className={cn(
                  'h-10 min-w-0 flex-1 rounded-full border bg-white/5 px-4 text-sm text-cream-50',
                  'placeholder:text-cream-100/35 focus:outline-none',
                  asCompany
                    ? 'border-gold-400/50 focus:border-gold-400'
                    : 'border-white/10 focus:border-gold-400/60'
                )}
              />
              <button
                type="button"
                onClick={() => setEmojiFor((v) => (v === 'main' ? null : 'main'))}
                aria-label="Эмодзи"
                aria-expanded={emojiFor === 'main'}
                className={cn(
                  'flex h-10 w-9 shrink-0 items-center justify-center rounded-full text-cream-100/60 transition-colors hover:bg-white/10 hover:text-gold-300',
                  emojiFor === 'main' && 'bg-white/10 text-gold-300'
                )}
              >
                <Smile size={19} />
              </button>
              <button
                type="button"
                onClick={() => void send()}
                disabled={!text.trim() || sending}
                aria-label="Отправить комментарий"
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-gold-400 text-ink-950 transition hover:bg-gold-300 disabled:opacity-40"
              >
                {sending ? <Loader2 size={16} className="animate-spin" /> : <Send size={16} />}
              </button>
            </div>
          </>
        ) : (
          <button
            type="button"
            onClick={() => navigate('/signin')}
            className="mb-1 w-full rounded-full bg-white/10 py-2.5 text-sm font-semibold text-cream-50 hover:bg-white/15"
          >
            Войдите, чтобы комментировать
          </button>
        )}
      </div>
    </motion.div>
  );
}
