import type { LegacyAny } from '@/lib/legacyTypes';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppLayout } from '@/components/AppLayout';
import { ImageLightbox } from '@/components/ImageLightbox';
import { toast } from '@/components/Toast';
import { useAuth } from '@/lib/auth';
import { navigate } from '@/lib/router';
import type { Route } from '@/lib/router';
import { useSEO } from '@/lib/seo';
import {
  fetchConversations, fetchMessages, sendMessage, sendMessageWithAttachment,
  markConversationRead, fetchQuickMessages, createSupportTicket,
} from '@/lib/api';
import { socket } from '@/lib/socket';
import type { Conversation, Message, Attachment, SiteSettings, Category } from '@/lib/types';
import { formatChatTime, formatPrice, cn } from '@/lib/utils';
import { getQuickReplies } from '@/lib/quickReplies';
import { safeAttachmentUrl } from '@/lib/url';
import {
  MessageSquare, Paperclip, Mic, Send, Search as SearchIcon, LifeBuoy,
  X, FileText, Play, Pause, ArrowLeft, CheckCheck, Bot, Smile,
} from 'lucide-react';
import { ChatEmojiPicker } from '@/components/chat/ChatEmojiPicker';

interface MessagesPageProps {
  settings: SiteSettings | null;
  categories: Category[];
  route: Route;
  onSearch: (q: string, c: string) => void;
  /** /support — открыть чат с техподдержкой сразу. */
  tab?: 'support';
}

/** Продажа — я продавец в диалоге, Покупка — я покупатель. */
type Tab = 'selling' | 'buying';

const MAX_UPLOAD_BYTES = 15 * 1024 * 1024;

/** Голосовое считаем файлом-аудио, а не документом. */
function isVoice(a: Attachment): boolean {
  return a.mime_type?.startsWith('audio/') ?? false;
}
function isImage(a: Attachment): boolean {
  return a.mime_type?.startsWith('image/') ?? false;
}

function formatDuration(sec?: number | null): string {
  const s = Math.max(0, Math.round(sec ?? 0));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
function formatBytes(n: number): string {
  if (!n) return '';
  if (n < 1024) return `${n} Б`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} КБ`;
  return `${(n / (1024 * 1024)).toFixed(1)} МБ`;
}

/**
 * Сообщения в оформлении шаблона: слева список диалогов с вкладками
 * «Продажа / Покупка» и поддержкой, справа переписка с пузырями и
 * полем ввода. На телефоне — один экран за раз.
 */
export function MessagesPage({ settings, categories, route, onSearch, tab: initialTab }: MessagesPageProps) {
  const { user, loading: authLoading } = useAuth();
  useSEO({ title: `Сообщения — ${settings?.site_name ?? 'Объявления'}`, noindex: true });

  const [tab, setTab] = useState<Tab>('selling');
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [active, setActive] = useState<Conversation | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [quick, setQuick] = useState<{ id: number; title: string; text: string }[]>([]);
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [draft, setDraft] = useState('');
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [viewer, setViewer] = useState<{ images: string[]; index: number } | null>(null);

  const fileRef = useRef<HTMLInputElement>(null);
  const draftRef = useRef<HTMLInputElement>(null);
  const bottomRef = useRef<HTMLDivElement>(null);

  const convId = route?.query?.get('id') || route?.params?.id || '';

  useEffect(() => {
    if (!authLoading && !user) navigate('/signin');
  }, [user, authLoading]);

  const loadConversations = useCallback(async () => {
    try {
      setConversations(await fetchConversations());
    } catch {
      /* ignore */
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!user) return;
    loadConversations();
    fetchQuickMessages().then(setQuick).catch(() => {});
  }, [user, loadConversations]);

  // Фильтрация по вкладке: продажа / покупка.
  // Сервер сортирует по дате создания, а нужен порядок живой переписки.
  const byActivity = (a: Conversation, b: Conversation) =>
    new Date(b.last_message_at ?? b.created_at).getTime() -
    new Date(a.last_message_at ?? a.created_at).getTime();

  const personal = conversations.filter((c) => !c.is_support).sort(byActivity);
  const selling = personal.filter((c) => c.seller_id === user?.id);
  const buying = personal.filter((c) => c.buyer_id === user?.id && c.seller_id !== user?.id);
  const support = conversations.filter((c) => c.is_support).sort(byActivity);

  const search = query.trim().toLowerCase();
  const match = (c: Conversation) =>
    !search ||
    (c.other_participant?.name ?? '').toLowerCase().includes(search) ||
    (c.listing?.title ?? '').toLowerCase().includes(search) ||
    (c.last_message ?? '').toLowerCase().includes(search);

  const list = (tab === 'selling' ? selling : buying).filter(match);

  // Подсказки в поле ввода: поддержка — серверные шаблоны, личные чаты —
  // по категории объявления и роли (продавец/покупатель).
  const isChatSeller = !!active && active.seller_id === user?.id;
  const chatQuick = !active
    ? []
    : active.is_support
      ? quick.map((q) => ({ key: `q${q.id}`, title: q.title, text: q.text }))
      : getQuickReplies({ categoryName: active.listing?.category_name, isSeller: isChatSeller });

  // Назад из переписки: на реальную предыдущую страницу, а если открыли
  // диалог внутри /messages — обратно к списку диалогов (не в объявление).
  const closeChat = useCallback(() => {
    setActive(null);
    if (convId) {
      if (window.history.length > 1) {
        window.history.back();
      } else {
        navigate('/messages');
      }
    }
  }, [convId]);

  const openConversation = useCallback(async (conv: Conversation) => {
    setActive(conv);
    setMessages([]);
    try {
      setMessages(await fetchMessages(conv.id));
      await markConversationRead(conv.id).catch(() => {});
      setConversations((prev) =>
        prev.map((c) => (c.id === conv.id ? { ...c, unread_count: 0 } : c))
      );
    } catch {
      /* ignore */
    }
  }, []);

  // Открытие диалога по ?id= в адресной строке.
  useEffect(() => {
    if (!convId || !conversations.length) return;
    const found = conversations.find((c) => c.id === convId);
    if (found) openConversation(found);
  }, [convId, conversations, openConversation]);

  // /support — сразу открыть переписку с поддержкой.
  const supportRef = useRef(false);
  useEffect(() => {
    if (initialTab !== 'support' || !loading) return;
    if (supportRef.current) return;
    supportRef.current = true;
    openSupport();
    // openSupport — обычная функция компонента; supportRef гарантирует
    // однократный вызов, поэтому намеренно не включаем её в deps.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialTab, loading]);

  // Новое сообщение по WebSocket.
  useEffect(() => {
    if (!user) return;
    const unsub = socket.on('new_message', (data: LegacyAny) => {
      if (data?.conversationId === active?.id && data.message) {
        setMessages((prev) => (prev.some((m) => m.id === data.message.id) ? prev : [...prev, data.message]));
      }
      loadConversations();
    });
    return unsub;
  }, [user, active?.id, loadConversations]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length]);

  async function send() {
    const text = draft.trim();
    if (!text || !active || sending) return;
    setSending(true);
    try {
      const m = await sendMessage(active.id, text);
      setMessages((prev) => (prev.some((x) => x.id === m.id) ? prev : [...prev, m]));
      setDraft('');
      setEmojiOpen(false);
      loadConversations();
    } catch (e: LegacyAny) {
      toast.error(e?.message ?? 'Не удалось отправить');
    } finally {
      setSending(false);
    }
  }

  async function sendQuick(text: string) {
    if (!active || sending) return;
    setSending(true);
    try {
      const m = await sendMessage(active.id, text);
      setMessages((prev) => (prev.some((x) => x.id === m.id) ? prev : [...prev, m]));
      loadConversations();
    } catch (e: LegacyAny) {
      toast.error(e?.message ?? 'Не удалось отправить');
    } finally {
      setSending(false);
    }
  }

  /** Вставка эмодзи в черновик на позицию курсора. */
  function insertEmoji(emoji: string) {
    const el = draftRef.current;
    const start = el?.selectionStart ?? draft.length;
    const end = el?.selectionEnd ?? draft.length;
    const next = draft.slice(0, start) + emoji + draft.slice(end);
    setDraft(next);
    requestAnimationFrame(() => {
      el?.focus();
      const pos = Math.min(start + emoji.length, next.length);
      try {
        el?.setSelectionRange(pos, pos);
      } catch {
        /* поле не в фокусе */
      }
    });
  }

  async function sendFile(file: File, duration?: number | null) {
    if (!active || sending) return;
    if (file.size > MAX_UPLOAD_BYTES) {
      toast.error('Файл больше 15 МБ');
      return;
    }
    setSending(true);
    try {
      const m = await sendMessageWithAttachment(active.id, '', file, duration ?? null);
      setMessages((prev) => (prev.some((x) => x.id === m.id) ? prev : [...prev, m]));
      loadConversations();
    } catch (e: LegacyAny) {
      toast.error(e?.message ?? 'Не удалось прикрепить файл');
    } finally {
      setSending(false);
    }
  }

  /**
   * Единственная точка входа в поддержку: открывает последний чат, а если
   * обращений ещё не было — создаёт пустой, чтобы можно было сразу писать.
   */
  async function openSupport() {
    if (support[0]) {
      openConversation(support[0]);
      return;
    }
    try {
      const res = await createSupportTicket('Обращение в поддержку', '');
      await loadConversations();
      openConversation(res.conversation);
    } catch (e: LegacyAny) {
      toast.error(e?.message ?? 'Не удалось открыть чат с поддержкой');
    }
  }

  return (
    <AppLayout settings={settings} categories={categories} onSearch={onSearch} hideFooter flush>
      <div className="ok-messenger">
        {/* ---------- Левая колонка: список диалогов ---------- */}
        <div className={cn('ok-conv-pane', active && 'is-hidden-mobile')}>
          <div className="ok-conv-pane-head">
            <h1>Сообщения</h1>
            <button
              type="button"
              onClick={openSupport}
              className="ok-icon-btn"
              aria-label="Техподдержка"
              title="Техподдержка"
            >
              <LifeBuoy />
            </button>
          </div>

          <div className="ok-conv-tabs">
            {([
              { key: 'selling' as const, label: 'Продажа', count: selling.length },
              { key: 'buying' as const, label: 'Покупка', count: buying.length },
            ]).map((t) => (
              <button
                key={t.key}
                type="button"
                onClick={() => setTab(t.key)}
                className={cn('ok-conv-tab', tab === t.key && 'active')}
              >
                {t.label}
                {t.count > 0 && <span style={{ marginLeft: 5, opacity: 0.6 }}>{t.count}</span>}
              </button>
            ))}
          </div>

          <div className="ok-conv-search">
            <SearchIcon size={15} />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Поиск чатов, объявлений"
              aria-label="Поиск чатов"
            />
            {query && (
              <button type="button" onClick={() => setQuery('')} aria-label="Очистить">
                <X size={14} />
              </button>
            )}
          </div>

          <div className="ok-conv-scroll">
            <button
              type="button"
              onClick={openSupport}
              className={cn('ok-conv', active?.is_support && 'active')}
            >
              <span className="ok-conv-avatar" style={{ background: 'var(--circle)' }}>
                <LifeBuoy size={18} />
              </span>
              <span className="ok-conv-body">
                <span className="ok-conv-top">
                  <strong>Техподдержка</strong>
                </span>
                <small>{support[0]?.last_message ?? 'Задать вопрос'}</small>
              </span>
              {(support[0]?.unread_count ?? 0) > 0 && (
                <span className="ok-conv-unread">{support[0]!.unread_count}</span>
              )}
            </button>

            {loading ? (
              <div style={{ padding: 12, display: 'grid', gap: 8 }}>
                {Array.from({ length: 5 }).map((_, i) => (
                  <div key={i} className="skeleton" style={{ height: 58, borderRadius: 12 }} />
                ))}
              </div>
            ) : list.length === 0 ? (
              <p className="ok-conv-empty">
                {search
                  ? 'Ничего не найдено'
                  : tab === 'selling'
                    ? 'Нет диалогов по вашим объявлениям'
                    : 'Нет диалогов по покупкам'}
              </p>
            ) : (
              list.map((c) => {
                const img = c.listing?.images?.[0];
                const name = c.other_participant?.name || 'Пользователь';
                return (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => openConversation(c)}
                    className={cn('ok-conv', active?.id === c.id && 'active')}
                  >
                    {img ? (
                      <span className="ok-conv-avatar"><img src={img} alt="" /></span>
                    ) : (
                      <span className="ok-conv-avatar">{(name[0] ?? '?').toUpperCase()}</span>
                    )}
                    <span className="ok-conv-body">
                      <span className="ok-conv-top">
                        <strong>{name}</strong>
                        <time>
                          {c.last_message_at
                            ? new Date(c.last_message_at).toLocaleString('ru-RU', {
                                day: '2-digit',
                                month: '2-digit',
                                hour: '2-digit',
                                minute: '2-digit',
                              })
                            : ''}
                        </time>
                      </span>
                      <small>{c.listing?.title ?? 'Без объявления'}</small>
                    </span>
                    {(c.unread_count ?? 0) > 0 && (
                      <span className="ok-conv-unread">{c.unread_count}</span>
                    )}
                  </button>
                );
              })
            )}
          </div>
        </div>

        {/* ---------- Правая колонка: переписка ---------- */}
        <div className={cn('ok-chat-pane', !active && 'is-hidden-mobile')}>
          {!active ? (
            <div className="ok-chat-empty">
              <MessageSquare size={40} />
              <p>Выберите диалог</p>
            </div>
          ) : (
            <>
              <div className="ok-chat-head">
                <button
                  type="button"
                  onClick={closeChat}
                  className="ok-chat-back"
                  aria-label="Назад"
                >
                  <ArrowLeft size={18} />
                </button>
                {active.listing?.images?.[0] ? (
                  <span className="ok-conv-avatar" style={{ width: 38, height: 38 }}>
                    <img src={active.listing.images[0]} alt="" />
                  </span>
                ) : (
                  <span className="ok-conv-avatar" style={{ width: 38, height: 38 }}>
                    {(active.other_participant?.name?.[0] ?? '?').toUpperCase()}
                  </span>
                )}
                <div style={{ minWidth: 0, flex: 1 }}>
                  <strong>
                    {active.is_support ? 'Техподдержка' : active.other_participant?.name || 'Пользователь'}
                  </strong>
                  {active.listing?.title && (
                    <button
                      type="button"
                      onClick={() => navigate(`/product/${active.listing!.slug}`)}
                      style={{
                        display: 'block',
                        padding: 0,
                        border: 0,
                        background: 'none',
                        cursor: 'pointer',
                        color: 'var(--primary)',
                        font: 'inherit',
                        maxWidth: '100%',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      <small>
                        {active.listing.title}
                        {active.listing.price > 0
                          ? ` · ${formatPrice(active.listing.price, active.listing.currency)}`
                          : ''}
                      </small>
                    </button>
                  )}
                </div>
              </div>

              {active.first_message && messages.length > 1 && (
                <div className="ok-chat-context">
                  <p>{active.seller_id === user?.id ? 'Покупатель' : 'Продавец'} предлагает</p>
                  <p>{active.first_message}</p>
                </div>
              )}

              <div className="ok-chat-history">
                {messages.length === 0 ? (
                  <p className="ok-conv-empty">Сообщений пока нет</p>
                ) : (
                  messages.map((m) => {
                    const mine = m.sender_id === user?.id;
                    const atts = m.attachments ?? [];
                    const images = atts
                      .filter(isImage)
                      .map((a) => safeAttachmentUrl(a.file_path))
                      .filter((url): url is string => !!url);
                    return (
                      <div key={m.id} className={cn('ok-bubble-row', mine && 'mine')}>
                        <div className={cn('ok-bubble', mine && 'mine')}>
                          {m.is_ai ? (
                            <p className="ok-bubble-sender ok-ai-sender"><Bot size={11} /> AI-помощник</p>
                          ) : !mine ? (
                            <p className="ok-bubble-sender">{m.sender_name}</p>
                          ) : null}
                          {m.body && <p className="ok-bubble-text">{m.body}</p>}
                          {atts.length > 0 && (
                            <div className={cn('ok-bubble-attachments', images.length > 1 && 'grid')}>
                              {atts.map((a) => (
                                <AttachmentView
                                  key={a.id}
                                  att={a}
                                  images={images}
                                  onOpenImage={(i) => setViewer({ images, index: i })}
                                />
                              ))}
                            </div>
                          )}
                          <p className="ok-bubble-time">
                            {formatChatTime(m.created_at)}
                            {mine && (
                              <CheckCheck
                                size={12}
                                aria-label={m.read_at ? 'Прочитано' : 'Отправлено'}
                                className={cn('ok-bubble-ticks', m.read_at && 'is-read')}
                              />
                            )}
                          </p>
                        </div>
                      </div>
                    );
                  })
                )}
                <div ref={bottomRef} />
              </div>

              {chatQuick.length > 0 && (
                <div className="ok-quick-chips">
                  {chatQuick.map((q) => (
                    <button
                      key={q.key}
                      type="button"
                      onClick={() => sendQuick(q.text)}
                      disabled={sending}
                      className="ok-chip"
                      title={q.text}
                    >
                      {q.title}
                    </button>
                  ))}
                </div>
              )}

              <div className="ok-chat-compose">
                {emojiOpen && (
                  <ChatEmojiPicker onPick={insertEmoji} onClose={() => setEmojiOpen(false)} />
                )}
                <button
                  type="button"
                  onClick={() => fileRef.current?.click()}
                  aria-label="Прикрепить файл"
                  title="Прикрепить файл"
                  className="ok-compose-btn"
                >
                  <Paperclip size={18} />
                </button>
                <input
                  ref={fileRef}
                  type="file"
                  style={{ display: 'none' }}
                  onChange={(e) => {
                    const f = e.target.files?.[0] ?? null;
                    if (f) sendFile(f);
                    e.target.value = '';
                  }}
                />
                <input
                  ref={draftRef}
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault();
                      send();
                    }
                  }}
                  placeholder="Сообщение…"
                  aria-label="Сообщение"
                />
                <button
                  type="button"
                  onClick={() => setEmojiOpen((v) => !v)}
                  aria-label="Эмодзи"
                  aria-expanded={emojiOpen}
                  className={cn('ok-compose-btn', emojiOpen && 'is-active')}
                >
                  <Smile size={18} />
                </button>
                {draft.trim() ? (
                  <button
                    type="button"
                    onClick={send}
                    disabled={sending}
                    aria-label="Отправить"
                    className="ok-compose-btn send"
                  >
                    <Send size={17} />
                  </button>
                ) : (
                  <VoiceRecorder onSend={(blob, seconds) => sendFile(new File([blob], 'voice.webm', { type: blob.type }), seconds)} />
                )}
              </div>
            </>
          )}
        </div>
      </div>

      {viewer && (
        <ImageLightbox
          images={viewer.images}
          index={viewer.index}
          onIndexChange={(index) => setViewer((v) => (v ? { ...v, index } : v))}
          onClose={() => setViewer(null)}
        />
      )}
    </AppLayout>
  );
}

/** Вложение: картинка, документ или голосовое с проигрывателем. */
function AttachmentView({
  att,
  images,
  onOpenImage,
}: {
  att: Attachment;
  images: string[];
  onOpenImage: (indexInImages: number) => void;
}) {
  const [playing, setPlaying] = useState(false);
  // У голосовых, записанных до появления duration_seconds, длительность в БД
  // нулевая — берём её из самого файла, иначе в пузыре показывалось «0:00».
  const [measured, setMeasured] = useState<number | null>(null);
  const audioRef = useRef<HTMLAudioElement>(null);
  const safeSrc = safeAttachmentUrl(att.file_path);
  if (!safeSrc) return <span className="ok-attach-doc">Вложение недоступно</span>;

  if (isImage(att)) {
    const idx = images.indexOf(safeSrc);
    return (
      <button
        type="button"
        onClick={() => onOpenImage(idx)}
        className="ok-attach-image"
        title="Открыть полностью"
      >
        <img src={safeSrc} alt={att.file_name} />
      </button>
    );
  }

  if (isVoice(att)) {
    return (
      <div className="ok-attach-voice">
        <button
          type="button"
          onClick={() => {
            const a = audioRef.current;
            if (!a) return;
            if (a.paused) { void a.play(); setPlaying(true); } else { a.pause(); setPlaying(false); }
          }}
          aria-label={playing ? 'Пауза' : 'Слушать'}
        >
          {playing ? <Pause size={14} /> : <Play size={14} style={{ marginLeft: 2 }} />}
        </button>
        <audio
          ref={audioRef}
          src={safeSrc}
          preload="metadata"
          onLoadedMetadata={(e) => {
            const d = e.currentTarget.duration;
            if (Number.isFinite(d) && d > 0) setMeasured(Math.round(d));
          }}
          onEnded={() => setPlaying(false)}
          onPause={() => setPlaying(false)}
        />
        <span style={{ fontSize: 11.5, fontVariantNumeric: 'tabular-nums', opacity: 0.75 }}>
          {formatDuration(att.duration_seconds || measured)}
        </span>
      </div>
    );
  }

  return (
    <a href={safeSrc} download={att.file_name} className="ok-attach-doc">
      <FileText size={14} style={{ flexShrink: 0 }} />
      <span>{att.file_name}</span>
      <span style={{ flexShrink: 0, opacity: 0.6 }}>{formatBytes(att.size)}</span>
    </a>
  );
}

/** Кнопка микрофона: запись голосового через MediaRecorder. */
function VoiceRecorder({ onSend }: { onSend: (blob: Blob, seconds: number) => void }) {
  const [recording, setRecording] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const recRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<BlobPart[]>([]);
  const timerRef = useRef<number | null>(null);
  const startedAtRef = useRef(0);

  // Сбрасываем таймеры при размонтировании, иначе setInterval «зависнет».
  useEffect(() => () => {
    if (timerRef.current) window.clearInterval(timerRef.current);
    recRef.current?.stream.getTracks().forEach((t) => t.stop());
  }, []);

  async function start() {
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      toast.error('Браузер не поддерживает запись голоса');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const rec = new MediaRecorder(stream);
      chunksRef.current = [];
      rec.ondataavailable = (e) => { if (e.data.size > 0) chunksRef.current.push(e.data); };
      rec.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        const secs = Math.round((Date.now() - startedAtRef.current) / 1000);
        const blob = new Blob(chunksRef.current, { type: rec.mimeType || 'audio/webm' });
        if (secs < 1 || blob.size < 1000) { toast.info('Слишком короткое голосовое'); return; }
        onSend(blob, secs);
      };
      rec.start();
      recRef.current = rec;
      startedAtRef.current = Date.now();
      setRecording(true);
      setSeconds(0);
      timerRef.current = window.setInterval(() => setSeconds((s) => s + 1), 1000);
    } catch {
      toast.error('Нет доступа к микрофону');
    }
  }

  function stop() {
    if (timerRef.current) { window.clearInterval(timerRef.current); timerRef.current = null; }
    setRecording(false);
    recRef.current?.stop();
  }

  if (!recording) {
    return (
      <button
        type="button"
        onClick={start}
        aria-label="Записать голосовое"
        title="Записать голосовое"
        className="ok-compose-btn voice"
      >
        <Mic size={17} />
      </button>
    );
  }

  return (
    <div className="ok-voice-recording">
      <i />
      <span style={{ fontSize: 13, fontVariantNumeric: 'tabular-nums' }}>{formatDuration(seconds)}</span>
      <button type="button" onClick={stop} aria-label="Отправить голосовое">
        <Send size={15} />
      </button>
    </div>
  );
}
