
import { getErrorMessage } from '@/lib/utils';
import { safeAttachmentUrl } from '@/lib/url';
import { useEffect, useState, useRef, useCallback } from 'react';
import { AppLayout } from '@/components/AppLayout';
import { toast } from '@/components/Toast';
import { ReportButton } from '@/components/ReportButton';
import { useAuth } from '@/lib/auth';
import { navigate, redirectToAuthCurrent } from '@/lib/router';
import { useSEO } from '@/lib/seo';
import { fetchMessages, sendMessageWithAttachment, markConversationRead, fetchSupportTickets, fetchConversationById } from '@/lib/api';
import { socket } from '@/lib/socket';
import type { SiteSettings, Category, Conversation, Message } from '@/lib/types';
import { formatDateTime, formatPrice, cn } from '@/lib/utils';
import { Send, ArrowLeft, Paperclip, Image as ImageIcon, Tag, FileText, ShieldCheck, X } from 'lucide-react';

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
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  // Системное предупреждение показывается один раз при первом открытии диалога.
  const [showSafetyNotice, setShowSafetyNotice] = useState(false);
  const bottomRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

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
      setMessages(data);
      await markConversationRead(conversationId).catch(() => {});
    } catch {
      setMessages([]);
    }
    setLoading(false);
  }, [user, conversationId, isSupport]);

  useEffect(() => { load(); }, [load]);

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
    return () => {
      unsub();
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
    } catch (e) {
      toast.error(getErrorMessage(e, 'Не удалось отправить'));
    }
    setSending(false);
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

  return (
    <AppLayout settings={settings} categories={categories} onSearch={onSearch} hideFooter flush>
      <div className="ok-messenger" style={{ border: 0 }}>
        <div className="ok-chat-pane">
          <div className="ok-chat-head">
            <button
              type="button"
              onClick={() => navigate(isSupport ? '/support' : '/messages')}
              className="ok-chat-back"
              style={{ display: 'grid' }}
              aria-label="Назад к сообщениям"
              title="Назад к сообщениям"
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
                <ReportButton
                  targetType="conversation"
                  targetId={conversationId}
                  label="Пожаловаться на диалог"
                  variant="icon"
                />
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
                return (
                  <div key={msg.id} className={cn('ok-bubble-row', isMine && 'mine')}>
                    <div className={cn('ok-bubble', isMine && 'mine')}>
                      {!isMine && <p className="ok-bubble-sender">{msg.sender_name || name}</p>}
                      {msg.body && <p className="ok-bubble-text">{msg.body}</p>}
                      {msg.attachments && msg.attachments.length > 0 && (
                        <div className="ok-bubble-attachments">
                          {msg.attachments.map((a) => {
                            const href = safeAttachmentUrl(a.file_path);
                            if (!href) return null;
                            return (
                              <a
                                key={a.id}
                                href={href}
                                target="_blank"
                                rel="noreferrer"
                                className="ok-attach-doc"
                              >
                                {a.mime_type?.startsWith('image/') ? <ImageIcon size={14} /> : <FileText size={14} />}
                                <span>{a.file_name || 'Вложение'}</span>
                              </a>
                            );
                          })}
                        </div>
                      )}
                      <p className="ok-bubble-time">{formatDateTime(msg.created_at)}</p>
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
                );
              })
            )}
            <div ref={bottomRef} />
          </div>

          {file && (
            <div className="ok-quick-bar" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <ImageIcon size={15} style={{ color: 'var(--primary)', flexShrink: 0 }} />
              <span style={{ flex: 1, minWidth: 0, fontSize: 12.5, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {file.name}
              </span>
              <button type="button" onClick={() => setFile(null)} className="ok-text-btn" style={{ fontSize: 12 }}>
                Убрать
              </button>
            </div>
          )}

          <div className="ok-chat-compose">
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
              accept="image/*"
              style={{ display: 'none' }}
              onChange={(e) => setFile(e.target.files?.[0] ?? null)}
            />
            <input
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
              onClick={send}
              disabled={sending || (!text.trim() && !file)}
              aria-label="Отправить"
              className="ok-compose-btn send"
            >
              <Send size={17} />
            </button>
          </div>
        </div>
      </div>
    </AppLayout>
  );
}
