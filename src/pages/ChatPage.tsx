
import { getErrorMessage, formatChatTime, formatPrice, cn } from '@/lib/utils';
import { getQuickReplies } from '@/lib/quickReplies';
import { safeAttachmentUrl } from '@/lib/url';
import { Fragment, useEffect, useState, useRef, useCallback } from 'react';
import { AppLayout } from '@/components/AppLayout';
import { toast } from '@/components/Toast';
import { ReportButton } from '@/components/ReportButton';
import { ImageLightbox } from '@/components/ImageLightbox';
import { AttachmentView, VoiceRecorder } from '@/components/chat/ChatExtras';
import { ChatEmojiPicker } from '@/components/chat/ChatEmojiPicker';
import { useAuth } from '@/lib/auth';
import { navigate, redirectToAuthCurrent } from '@/lib/router';
import { useSEO } from '@/lib/seo';
import {
  fetchMessages, sendMessage, sendMessageWithAttachment, markConversationRead,
  fetchSupportTickets, fetchConversationById, updateMessage, deleteMessage, fetchQuickMessages,
} from '@/lib/api';
import { socket } from '@/lib/socket';
import type { SiteSettings, Category, Conversation, Message } from '@/lib/types';
import { Send, ArrowLeft, Paperclip, Tag, FileText, ShieldCheck, X, Check, CheckCheck, Pencil, Trash2, Bot, Smile } from 'lucide-react';

interface ChatPageProps {
  settings: SiteSettings | null;
  categories: Category[];
  onSearch: (q: string, c: string) => void;
  conversationId: string;
  isSupport?: boolean;
}

/**
 * Отдельная переписка в оформлении шаблона: шапка с собеседником и
 * объявлением, история сообщений пузырями и поле ввода с вложением.
 * Логика прежняя — REST-загрузка, WebSocket, отметка о прочтении.
 */
export function ChatPage({ settings, categories, onSearch, conversationId, isSupport = false }: ChatPageProps) {
  const { user } = useAuth();
  const [conversation, setConversation] = useState<Conversation | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [text, setText] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [quick, setQuick] = useState<{ id: number; title: string; text: string }[]>([]);
  const [viewer, setViewer] = useState<{ images: string[]; index: number } | null>(null);
  // Первое непрочитанное входящее на момент открытия — разделитель как в Avito.
  const [firstUnreadId, setFirstUnreadId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editText, setEditText] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);
  // Системное предупреждение показывается один раз при первом открытии диалога.
  const [showSafetyNotice, setShowSafetyNotice] = useState(false);
  const bottomRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useSEO({ title: isSupport ? `Обращение — ${settings?.site_name ?? 'Объявления'}` : `Чат — ${settings?.site_name ?? 'Объявления'}`, noindex: true });

  const load = useCallback(async () => {
    if (!user) return;
    try {
      if (isSupport) {
        const tickets = await fetchSupportTickets();
        const found = tickets.find((t) => t.id === conversationId) ?? null;
        setConversation(found);
      } else {
        // Load full conversation details (incl. listing/ad info) from the API
        const detail = await fetchConversationById(conversationId);
        setConversation(detail ?? ({ id: conversationId, buyer_id: null, seller_id: null, created_at: '' } as Conversation));
      }
      const data = await fetchMessages(conversationId);
      // Разделитель считаем ДО отметки о прочтении, иначе read_at уже будет
      // заполнен и «Непрочитанные сообщения» никогда не покажется.
      setFirstUnreadId(data.find((m) => m.sender_id !== user.id && !m.read_at)?.id ?? null);
      setMessages(data);
      await markConversationRead(conversationId).catch(() => {});
    } catch {
      setMessages([]);
    }
    setLoading(false);
  }, [user, conversationId, isSupport]);

  useEffect(() => { load(); }, [load]);

  // Быстрые ответы — те же шаблоны, что в мессенджере и панели оператора.
  useEffect(() => {
    if (!user) return;
    fetchQuickMessages().then(setQuick).catch(() => {});
  }, [user]);

  useEffect(() => {
    if (!user || !conversationId) return;
    const key = `okiok_chat_safety_v1:${user.id}:${conversationId}`;
    let seen = false;
    try { seen = localStorage.getItem(key) === '1'; } catch { /* приватный режим */ }
    if (seen) {
      setShowSafetyNotice(false);
      return;
    }
    setShowSafetyNotice(true);
    try { localStorage.setItem(key, '1'); } catch { /* не критично */ }
  }, [user, conversationId]);

  // Subscribe to real-time messages via WebSocket
  useEffect(() => {
    if (!user) return;
    socket.subscribe('conversation', conversationId);
    const unsub = socket.on('new_message', (data) => {
      // conversationId — UUID строка, Number(uuid) дал бы NaN и тихий пропуск.
      if (String(data.conversationId) === String(conversationId) && data.message) {
        setMessages((prev) => {
          // Deduplicate by message id
          if (prev.some((m) => m.id === data.message.id)) return prev;
          return [...prev, data.message];
        });
        // Mark as read since we're viewing this conversation
        markConversationRead(conversationId).catch(() => {});
      }
    });
    const unsubUpdated = socket.on('message_updated', (data) => {
      if (String(data.conversationId) !== String(conversationId) || !data.message) return;
      setMessages((prev) => prev.map((m) => (m.id === data.message.id ? { ...m, ...data.message } : m)));
    });
    const unsubDeleted = socket.on('message_deleted', (data) => {
      if (String(data.conversationId) !== String(conversationId)) return;
      setMessages((prev) => prev.filter((m) => m.id !== data.messageId));
    });
    return () => {
      unsub();
      unsubUpdated();
      unsubDeleted();
      socket.unsubscribe('conversation', conversationId);
    };
  }, [user, conversationId]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length]);

  async function send() {
    if ((!text.trim() && !file) || !user || sending) return;
    setSending(true);
    try {
      const data = await sendMessageWithAttachment(conversationId, text.trim(), file);
      setMessages((prev) => [...prev, data]);
      setText('');
      setFile(null);
      setEmojiOpen(false);
    } catch (e) {
      toast.error(getErrorMessage(e, 'Не удалось отправить'));
    }
    setSending(false);
  }

  /** Отправка вложения без текста (файл, картинка или голосовое). */
  async function sendFile(payload: File, duration?: number | null) {
    if (!user || sending) return;
    setSending(true);
    try {
      const data = await sendMessageWithAttachment(conversationId, '', payload, duration ?? null);
      setMessages((prev) => [...prev, data]);
    } catch (e) {
      toast.error(getErrorMessage(e, 'Не удалось прикрепить файл'));
    } finally {
      setSending(false);
    }
  }

  /** Вставка эмодзи в текст на позицию курсора. */
  function insertEmoji(emoji: string) {
    const el = inputRef.current;
    const start = el?.selectionStart ?? text.length;
    const end = el?.selectionEnd ?? text.length;
    const next = text.slice(0, start) + emoji + text.slice(end);
    setText(next);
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

  /** Быстрый ответ: готовый текст из шаблона уходит как обычное сообщение. */
  async function sendQuick(body: string) {
    if (!user || sending || !body.trim()) return;
    setSending(true);
    try {
      const m = await sendMessage(conversationId, body);
      setMessages((prev) => (prev.some((x) => x.id === m.id) ? prev : [...prev, m]));
    } catch (e) {
      toast.error(getErrorMessage(e, 'Не удалось отправить'));
    } finally {
      setSending(false);
    }
  }

  function startEdit(msg: Message) {
    setEditingId(msg.id);
    setEditText(msg.body ?? '');
  }

  async function saveEdit(msg: Message) {
    const body = editText.trim();
    if (!body) {
      toast.error('Текст сообщения пуст');
      return;
    }
    setSavingEdit(true);
    try {
      const updated = await updateMessage(conversationId, msg.id, body);
      setMessages((prev) => prev.map((m) => (m.id === msg.id ? { ...m, ...updated } : m)));
      setEditingId(null);
      setEditText('');
    } catch (e) {
      toast.error(getErrorMessage(e, 'Не удалось изменить сообщение'));
    } finally {
      setSavingEdit(false);
    }
  }

  async function removeMessage(msg: Message) {
    if (!window.confirm('Удалить сообщение?')) return;
    try {
      await deleteMessage(conversationId, msg.id);
      setMessages((prev) => prev.filter((m) => m.id !== msg.id));
    } catch (e) {
      toast.error(getErrorMessage(e, 'Не удалось удалить сообщение'));
    }
  }

  // Редирект — только в эффекте: navigate() во время рендера нарушает
  // правила React («Cannot update a component while rendering…») и
  // двоится в StrictMode.
  useEffect(() => {
    if (!user) redirectToAuthCurrent();
  }, [user]);

  if (!user) return null;

  const name = conversation?.other_participant?.name
    || (isSupport ? 'Поддержка' : 'Собеседник');
  const chatListing = !isSupport ? conversation?.listing ?? null : null;

  // Быстрые ответы: в поддержке — серверные шаблоны (их ведут в панели),
  // в личных чатах — подсказки по категории объявления и роли (продавец/покупатель).
  const isSeller = !!conversation && conversation.seller_id === user.id;
  const quickChips = isSupport
    ? quick.map((q) => ({ key: `q${q.id}`, title: q.title, text: q.text }))
    : getQuickReplies({ categoryName: chatListing?.category_name, isSeller });

  // Назад — к объявлению, из которого пришли в чат, а не в список сообщений.
  // Для поддержки и чатов без объявления оставляем прежний маршрут.
  function goBack() {
    if (!isSupport && chatListing?.slug) {
      navigate(`/product/${chatListing.slug}`);
      return;
    }
    navigate(isSupport ? '/support' : '/messages');
  }

  return (
    <AppLayout settings={settings} categories={categories} onSearch={onSearch} hideFooter flush>
      <div className="ok-messenger" style={{ border: 0 }}>
        <div className="ok-chat-pane">
          <div className="ok-chat-head">
            <button
              type="button"
              onClick={goBack}
              className="ok-chat-back"
              style={{ display: 'grid' }}
              aria-label="Назад"
              title="Назад"
            >
              <ArrowLeft size={18} />
            </button>

            {chatListing?.images?.[0] ? (
              <span className="ok-conv-avatar" style={{ width: 40, height: 40 }}>
                <img src={chatListing.images[0]} alt="" />
              </span>
            ) : (
              <span className="ok-conv-avatar" style={{ width: 40, height: 40 }}>
                {(name[0] ?? '?').toUpperCase()}
              </span>
            )}

            <div style={{ minWidth: 0, flex: 1 }}>
              <strong>{name}</strong>
              {chatListing?.title ? (
                <button
                  type="button"
                  onClick={() => navigate(`/product/${chatListing.slug}`)}
                  style={{
                    display: 'block',
                    padding: 0,
                    border: 0,
                    background: 'none',
                    cursor: 'pointer',
                    font: 'inherit',
                    maxWidth: '100%',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                    color: 'var(--primary)',
                  }}
                >
                  <small>{chatListing.title}</small>
                </button>
              ) : isSupport && conversation?.subject ? (
                <small>{conversation.subject}</small>
              ) : (
                <small>Личные сообщения</small>
              )}
            </div>

            {isSupport && conversation?.ticket_status && (
              <span className="badge" style={{ flexShrink: 0 }}>
                {conversation.ticket_status === 'closed' ? 'Закрыт' : conversation.ticket_status === 'answered' ? 'Отвечен' : 'Открыт'}
              </span>
            )}

            {!isSupport && (
              <div className="ok-chat-report-bar">
                {conversation?.other_participant?.id && (
                  <ReportButton
                    targetType="user"
                    targetId={conversation.other_participant.id}
                    label="Пожаловаться на собеседника"
                    variant="icon"
                  />
                )}
              </div>
            )}
          </div>

          {chatListing && (
            <div className="ok-chat-context">
              <p>Объявление</p>
              <p style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <Tag size={13} style={{ flexShrink: 0, color: 'var(--primary)' }} />
                <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {chatListing.title}
                </span>
                {chatListing.price > 0 && (
                  <b style={{ flexShrink: 0, color: 'var(--text)' }}>
                    {formatPrice(chatListing.price, chatListing.currency)}
                  </b>
                )}
              </p>
            </div>
          )}

          <div className="ok-chat-history">
            {showSafetyNotice && !loading && (
              <div className="ok-chat-safety" role="note">
                <ShieldCheck size={18} className="ok-chat-safety-icon" />
                <div className="ok-chat-safety-text">
                  <strong>Безопасность сделки</strong>
                  <p>
                    Не переходите по ссылкам и не переводите деньги вне OkiOk.
                    Проверяйте продавца и объявление. При подозрении на мошенничество
                    нажмите «Пожаловаться».
                  </p>
                </div>
                <button
                  type="button"
                  className="ok-chat-safety-close"
                  aria-label="Скрыть предупреждение"
                  onClick={() => setShowSafetyNotice(false)}
                >
                  <X size={14} />
                </button>
              </div>
            )}
            {loading ? (
              <div style={{ display: 'grid', gap: 8 }}>
                {Array.from({ length: 4 }).map((_, i) => (
                  <div
                    key={i}
                    className="skeleton"
                    style={{ height: 42, width: i % 2 ? '55%' : '65%', marginLeft: i % 2 ? 'auto' : 0, borderRadius: 18 }}
                  />
                ))}
              </div>
            ) : messages.length === 0 ? (
              <p className="ok-conv-empty">
                {isSupport ? 'Опишите вашу проблему — мы ответим в ближайшее время.' : 'Начните диалог'}
              </p>
            ) : (
              messages.map((msg) => {
                const isMine = msg.sender_id === user.id || (msg.sender_type === 'admin' && user.role === 'admin');
                const atts = msg.attachments ?? [];
                const images = atts
                  .filter((a) => a.mime_type?.startsWith('image/'))
                  .map((a) => safeAttachmentUrl(a.file_path))
                  .filter((url): url is string => !!url);
                return (
                  <Fragment key={msg.id}>
                    {firstUnreadId === msg.id && (
                      <div className="ok-chat-unread" role="separator">
                        <span>Непрочитанные сообщения</span>
                      </div>
                    )}
                    <div className={cn('ok-bubble-row', isMine && 'mine')}>
                      <div className={cn('ok-bubble', isMine && 'mine')}>
                        {msg.is_ai ? (
                          <p className="ok-bubble-sender ok-ai-sender"><Bot size={11} /> AI-помощник</p>
                        ) : !isMine ? (
                          <p className="ok-bubble-sender">{msg.sender_name || name}</p>
                        ) : null}
                        {editingId === msg.id ? (
                          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                            <input
                              className="input"
                              style={{ minWidth: 0, flex: 1 }}
                              value={editText}
                              onChange={(e) => setEditText(e.target.value)}
                              onKeyDown={(e) => { if (e.key === 'Enter') saveEdit(msg); }}
                              disabled={savingEdit}
                              autoFocus
                            />
                            <button type="button" onClick={() => saveEdit(msg)} disabled={savingEdit} aria-label="Сохранить" title="Сохранить">
                              <Check size={15} />
                            </button>
                            <button type="button" onClick={() => setEditingId(null)} aria-label="Отмена" title="Отмена">
                              <X size={15} />
                            </button>
                          </div>
                        ) : (
                          msg.body && <p className="ok-bubble-text">{msg.body}</p>
                        )}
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
                          {formatChatTime(msg.created_at)}
                          {isMine && (
                            <CheckCheck
                              size={12}
                              aria-label={msg.read_at ? 'Прочитано' : 'Отправлено'}
                              className={cn('ok-bubble-ticks', msg.read_at && 'is-read')}
                            />
                          )}
                        </p>
                        {isMine && editingId !== msg.id && (
                          <div style={{ display: 'flex', gap: 10, marginTop: 3, opacity: 0.6 }}>
                            {msg.body && (
                              <button type="button" onClick={() => startEdit(msg)} aria-label="Редактировать сообщение" title="Редактировать">
                                <Pencil size={12} />
                              </button>
                            )}
                            <button type="button" onClick={() => removeMessage(msg)} aria-label="Удалить сообщение" title="Удалить">
                              <Trash2 size={12} />
                            </button>
                          </div>
                        )}
                      </div>
                      {!isMine && (
                        <ReportButton
                          targetType="message"
                          targetId={msg.id}
                          label="Пожаловаться на сообщение"
                          variant="icon"
                          className="ok-chat-report"
                        />
                      )}
                    </div>
                  </Fragment>
                );
              })
            )}
            <div ref={bottomRef} />
          </div>

          {file && (
            <div className="ok-quick-bar" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <FileText size={15} style={{ color: 'var(--primary)', flexShrink: 0 }} />
              <span style={{ flex: 1, minWidth: 0, fontSize: 12.5, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {file.name}
              </span>
              <button type="button" onClick={() => setFile(null)} className="ok-text-btn" style={{ fontSize: 12 }}>
                Убрать
              </button>
            </div>
          )}

          {quickChips.length > 0 && (
            <div className="ok-quick-chips">
              {quickChips.map((q) => (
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
                if (f) setFile(f);
                e.target.value = '';
              }}
            />
            <input
              ref={inputRef}
              type="text"
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  send();
                }
              }}
              placeholder="Введите сообщение…"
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
            {text.trim() || file ? (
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
              <VoiceRecorder
                onSend={(blob, seconds) =>
                  sendFile(new File([blob], 'voice.webm', { type: blob.type }), seconds)
                }
              />
            )}
          </div>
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
