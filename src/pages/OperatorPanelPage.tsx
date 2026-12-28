import type { LegacyAny, LegacyAnyArray } from '@/lib/legacyTypes';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useAuth } from '@/lib/auth';
import { navigate, withReturnUrl } from '@/lib/router';
import {
  fetchSiteSettings,
  fetchOperatorStats, fetchSupportTickets, updateTicketStatus,
  fetchOperatorUsers, fetchOperatorUserDetail, fetchOperatorDisputes,
  resolveOperatorDispute, fetchMessages, sendMessageWithAttachment,
  escalateTicketToAdmin, updateTicketPriority,
  fetchQuickMessages, createQuickMessage,
  banOperatorUser, fetchOperatorUserListings, fetchOperatorUserReviews,
  blockOperatorListing, hideOperatorReview,
  fetchOperatorComplaints, resolveComplaint,
  fetchOperatorReviewComplaints, resolveOperatorReviewComplaint,
  assignTicketToMe, closeTicket,
  fetchOperatorAuctionDisputes, resolveOperatorAuctionDispute,
  escalateAuctionDispute, assignAuctionDispute, addAuctionDisputeNote,
} from '@/lib/api';
import type { QuickMessage } from '@/lib/api';
import type { ComplaintAction } from '@/lib/types';
import { toast } from '@/components/Toast';
import { cn, formatPrice, getErrorMessage } from '@/lib/utils';
import { useSEO } from '@/lib/seo';
import { socket } from '@/lib/socket';
import { Headphones, Search, Send, ChevronDown, Users, AlertTriangle, MessageSquare, Globe, Smile, Zap, X, Plus, Ban, EyeOff } from 'lucide-react';

type Tab = 'tickets' | 'users' | 'disputes' | 'complaints';
type UserTab = 'overview' | 'listings' | 'reviews' | 'orders' | 'payments' | 'spent' | 'notifications' | 'sessions';
type ComplaintTab = 'all' | 'pending' | 'resolved' | 'reviews';
type TicketFilter = 'all' | 'new' | 'open' | 'closed';

const DISPUTE_BADGES: Record<string, string> = {
  open: 'bg-blue-500/10 text-blue-400',
  pending: 'bg-yellow-500/10 text-yellow-400',
  escalated: 'bg-red-500/10 text-red-400',
  resolved: 'bg-green-500/10 text-green-400',
  disputed: 'bg-orange-500/10 text-orange-400',
  refunded: 'bg-red-500/10 text-red-400',
  completed: 'bg-green-500/10 text-green-400',
};

interface ModerationOption {
  value: ComplaintAction;
  label: string;
  desc: string;
}

const BASE_COMPLAINT_ACTIONS: ModerationOption[] = [
  { value: 'dismiss', label: 'Отклонить', desc: 'Жалоба не обоснована' },
  { value: 'warn', label: 'Предупредить', desc: 'Предупредить нарушителя' },
];

/** Действие, пересекающееся с самим объектом жалобы, зависит от target_type. */
const TARGET_COMPLAINT_ACTIONS: Record<string, ModerationOption> = {
  listing: { value: 'delete_listing', label: 'Удалить объявление', desc: 'Объявление будет удалено' },
  product: { value: 'delete_listing', label: 'Удалить товар', desc: 'Товар будет удалён' },
  message: { value: 'delete_message', label: 'Удалить сообщение', desc: 'Сообщение будет удалено из чата' },
  store: { value: 'block_store', label: 'Заблокировать магазин', desc: 'Витрина магазина будет закрыта' },
  story: { value: 'hide_story', label: 'Скрыть шопс', desc: 'Шопс будет скрыт из ленты' },
  story_reply: { value: 'delete_reply', label: 'Удалить комментарий', desc: 'Комментарий и ответы на него будут удалены' },
  review: { value: 'hide_review', label: 'Скрыть отзыв', desc: 'Отзыв будет скрыт' },
};

/** Человекочитаемые подписи типов жалоб (в списках и карточке жалобы). */
const TARGET_TYPE_LABELS: Record<string, string> = {
  user: 'Пользователь',
  listing: 'Объявление',
  product: 'Товар',
  message: 'Сообщение',
  store: 'Магазин',
  story: 'Шопс',
  story_reply: 'Комментарий',
  review: 'Отзыв',
  auction: 'Аукцион',
  conversation: 'Диалог',
};

function targetTypeLabel(type?: string): string {
  if (!type) return 'Пользователь';
  return TARGET_TYPE_LABELS[type] || type;
}

function getComplaintActions(targetType?: string): ModerationOption[] {
  const type = String(targetType || 'user').toLowerCase();
  const actions = [...BASE_COMPLAINT_ACTIONS];
  if (type === 'user' || !TARGET_COMPLAINT_ACTIONS[type]) {
    actions.push({ value: 'ban', label: 'Заблокировать', desc: 'Заблокировать пользователя' });
  }
  const specific = TARGET_COMPLAINT_ACTIONS[type];
  if (specific) actions.push(specific);
  return actions;
}

const EMOJI_CATEGORIES: Record<string, string[]> = {
  'Частые': ['👍', '👎', '👋', '🙏', '✅', '❌', '⚠️', '⏰', '💰', '📦', '🔧', '📝', '📞', '💬', '🤝', '😊'],
  'Реакции': ['👍', '👎', '❤️', '🔥', '⭐', '😊', '😢', '😡', '🤔', '💪', '🎉', '👀'],
  'Символы': ['✅', '❌', '⚠️', '⏳', '🔄', '📩', '📩', '💳', '🔑', '🔗', '📋', '🎯'],
  'Деньги': ['💰', '💵', '💳', '🏦', '💸', '🪙', '🤑', '💲'],
};

function EmojiPicker({ onSelect, onClose }: { onSelect: (emoji: string) => void; onClose: () => void }) {
  const [activeCategory, setActiveCategory] = useState('Частые');
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    }
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [onClose]);

  return (
    <div ref={ref} className="absolute bottom-full mb-2 right-0 bg-ink-800 border border-white/10 rounded-xl shadow-2xl z-30 w-[320px] overflow-hidden">
      <div className="flex gap-1 p-2 border-b border-white/5 overflow-x-auto">
        {Object.keys(EMOJI_CATEGORIES).map((cat) => (
          <button
            key={cat}
            onClick={() => setActiveCategory(cat)}
            className={cn(
              'px-2.5 py-1 text-xs rounded-lg whitespace-nowrap transition-colors',
              activeCategory === cat ? 'bg-white/10 text-cream-50' : 'text-cream-100/50 hover:text-cream-100/80'
            )}
          >
            {cat}
          </button>
        ))}
      </div>
      <div className="p-2 grid grid-cols-8 gap-0.5 max-h-[160px] overflow-y-auto">
        {(EMOJI_CATEGORIES[activeCategory] || []).map((emoji, i) => (
          <button
            key={i}
            onClick={() => { onSelect(emoji); onClose(); }}
            className="w-8 h-8 flex items-center justify-center text-lg hover:bg-white/10 rounded-lg transition-colors"
          >
            {emoji}
          </button>
        ))}
      </div>
    </div>
  );
}

function ChatView({ ticket, onTicketUpdated, quickMessages, onQuickMessagesUpdated, onViewUser }: {
  ticket: LegacyAny;
  onTicketUpdated: () => void;
  quickMessages: QuickMessage[];
  onQuickMessagesUpdated: (qm: QuickMessage[]) => void;
  onViewUser: (userId: string) => void;
}) {
  const [messages, setMessages] = useState<LegacyAnyArray>([]);
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [newMessage, setNewMessage] = useState('');
  const [showStatusMenu, setShowStatusMenu] = useState(false);
  const [showPriorityMenu, setShowPriorityMenu] = useState(false);
  const [showEscalateConfirm, setShowEscalateConfirm] = useState(false);
  const [showBanConfirm, setShowBanConfirm] = useState(false);
  const [banReason, setBanReason] = useState('');
  const [banLoading, setBanLoading] = useState(false);
  const [showCloseConfirm, setShowCloseConfirm] = useState(false);
  const [showEmoji, setShowEmoji] = useState(false);
  const [showQuickReplies, setShowQuickReplies] = useState(false);
  const [showAddQuickReply, setShowAddQuickReply] = useState(false);
  const [newQrTitle, setNewQrTitle] = useState('');
  const [newQrText, setNewQrText] = useState('');
  const [savingQr, setSavingQr] = useState(false);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const loadMessages = useCallback(async () => {
    try {
      const data = await fetchMessages(ticket.id);
      setMessages(data);
    } catch {
      toast.error('Не удалось загрузить сообщения');
    } finally {
      setLoading(false);
    }
  }, [ticket.id]);

  useEffect(() => {
    loadMessages();
    // Subscribe to real-time messages via WebSocket
    socket.subscribe('conversation', ticket.id);
    const unsub = socket.on('new_message', (data) => {
      if (String(data.conversationId) === String(ticket.id) && data.message) {
        setMessages((prev) => {
          if (prev.some((m) => m.id === data.message.id)) return prev;
          return [...prev, data.message];
        });
      }
    });
    return () => {
      unsub();
      socket.unsubscribe('conversation', ticket.id);
    };
  }, [loadMessages, ticket.id]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  const handleSend = async () => {
    const text = newMessage.trim();
    if (!text) return;
    setSending(true);
    try {
      await sendMessageWithAttachment(ticket.id, text);
      setNewMessage('');
      if (textareaRef.current) textareaRef.current.style.height = 'auto';
      await loadMessages();
      onTicketUpdated();
    } catch {
      toast.error('Не удалось отправить сообщение');
    } finally {
      setSending(false);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  };

  const handleTextareaInput = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    setNewMessage(e.target.value);
    const el = e.target;
    el.style.height = 'auto';
    el.style.height = Math.min(el.scrollHeight, 120) + 'px';
  };

  const handleStatusChange = async (value: string) => {
    try {
      await updateTicketStatus(ticket.id, value);
      toast.success('Статус обновлён');
      setShowStatusMenu(false);
      onTicketUpdated();
    } catch {
      toast.error('Ошибка');
    }
  };

  const handlePriorityChange = async (value: string) => {
    try {
      await updateTicketPriority(ticket.id, value);
      toast.success('Приоритет обновлён');
      setShowPriorityMenu(false);
      onTicketUpdated();
    } catch {
      toast.error('Ошибка');
    }
  };

  const handleEscalate = async () => {
    try {
      await escalateTicketToAdmin(ticket.id);
      toast.success('Билет передан администратору');
      setShowEscalateConfirm(false);
      onTicketUpdated();
    } catch {
      toast.error('Ошибка');
    }
  };

  const handleQuickReply = (text: string) => {
    setNewMessage(text);
    setShowQuickReplies(false);
    textareaRef.current?.focus();
  };

  const handleAssignToMe = async () => {
    try {
      await assignTicketToMe(ticket.id);
      toast.success('Билет назначен на вас');
      onTicketUpdated();
    } catch {
      toast.error('Ошибка');
    }
  };

  const handleCloseTicket = async () => {
    try {
      await closeTicket(ticket.id);
      toast.success('Билет закрыт');
      setShowCloseConfirm(false);
      onTicketUpdated();
    } catch {
      toast.error('Ошибка');
    }
  };

  const handleBanBuyer = async () => {
    if (!buyer.id) return;
    setBanLoading(true);
    try {
      await banOperatorUser(buyer.id, true, banReason || 'Нарушение правил поддержки');
      toast.success('Пользователь заблокирован');
      setShowBanConfirm(false);
      setBanReason('');
    } catch {
      toast.error('Ошибка');
    } finally {
      setBanLoading(false);
    }
  };

  const handleAddQuickReply = async () => {
    if (!newQrTitle.trim() || !newQrText.trim()) return;
    setSavingQr(true);
    try {
      await createQuickMessage(newQrTitle.trim(), newQrText.trim());
      toast.success('Быстрый ответ добавлен');
      setShowAddQuickReply(false);
      setNewQrTitle('');
      setNewQrText('');
      const qmData = await fetchQuickMessages();
      onQuickMessagesUpdated(qmData.filter(q => q.is_active));
    } catch {
      toast.error('Ошибка сохранения');
    } finally {
      setSavingQr(false);
    }
  };

  const handleEmojiSelect = (emoji: string) => {
    setNewMessage((prev) => prev + emoji);
    textareaRef.current?.focus();
  };

  const buyer = ticket.buyer || {};
  const statusLabel: Record<string, string> = { open: 'Новый', answered: 'В работе', closed: 'Закрыт' };
  const statusColor: Record<string, string> = { open: 'text-green-400', answered: 'text-yellow-400', closed: 'text-red-400' };

  function formatTime(dateStr: string) {
    if (!dateStr) return '';
    const d = new Date(dateStr);
    const now = new Date();
    const isToday = d.toDateString() === now.toDateString();
    const time = d.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
    return isToday ? time : d.toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit' }) + ' ' + time;
  }

  return (
    <div className="flex flex-col h-full">
      {/* Chat header */}
      <div className="flex items-center justify-between px-4 py-3 border-b border-white/5 bg-ink-800/60 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <button onClick={() => onViewUser(buyer.id)} className="text-sm font-semibold text-cream-50 truncate hover:text-gold-400 transition-colors text-left">
                {buyer.name || 'Клиент'}
              </button>
              <span className={cn('text-xs font-medium', statusColor[ticket.ticket_status || 'open'])}>
                {statusLabel[ticket.ticket_status || 'open']}
              </span>
            </div>
            <p className="text-[11px] text-cream-100/40 truncate">{buyer.email} • {buyer.phone || ''}</p>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <div className="relative">
            <button onClick={() => { setShowStatusMenu(!showStatusMenu); setShowPriorityMenu(false); }}
              className="px-2.5 py-1.5 bg-white/5 hover:bg-white/10 text-cream-100/80 rounded-lg text-xs font-medium transition-colors flex items-center gap-1.5">
              Статус <ChevronDown className="w-3 h-3" />
            </button>
            {showStatusMenu && (
              <div className="absolute right-0 top-full mt-1 bg-ink-800 border border-white/10 rounded-xl shadow-2xl z-20 min-w-[140px] overflow-hidden">
                {[['open','Новый','bg-green-400'],['answered','В работе','bg-yellow-400'],['closed','Закрыт','bg-red-400']].map(([v,l,c]) => (
                  <button key={v} onClick={() => handleStatusChange(v)}
                    className="flex items-center gap-2 w-full text-left px-4 py-2.5 text-sm text-cream-100/80 hover:bg-white/5 transition-colors">
                    <span className={cn('w-2 h-2 rounded-full', c)} />
                    {l}
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="relative">
            <button onClick={() => { setShowPriorityMenu(!showPriorityMenu); setShowStatusMenu(false); }}
              className="px-2.5 py-1.5 bg-white/5 hover:bg-white/10 text-cream-100/80 rounded-lg text-xs font-medium transition-colors flex items-center gap-1.5">
              Приоритет <ChevronDown className="w-3 h-3" />
            </button>
            {showPriorityMenu && (
              <div className="absolute right-0 top-full mt-1 bg-ink-800 border border-white/10 rounded-xl shadow-2xl z-20 min-w-[140px] overflow-hidden">
                {[['low','Низкий','bg-blue-400'],['normal','Средний','bg-cream-100/30'],['high','Высокий','bg-orange-400'],['urgent','Срочный','bg-red-400']].map(([v,l,c]) => (
                  <button key={v} onClick={() => handlePriorityChange(v)}
                    className="flex items-center gap-2 w-full text-left px-4 py-2.5 text-sm text-cream-100/80 hover:bg-white/5 transition-colors">
                    <span className={cn('w-2 h-2 rounded-full', c)} />
                    {l}
                  </button>
                ))}
              </div>
            )}
          </div>

          <button onClick={() => setShowEscalateConfirm(true)}
            className="px-2.5 py-1.5 bg-orange-500/10 hover:bg-orange-500/20 text-orange-400 rounded-lg text-xs font-medium transition-colors">
            Админу
          </button>

          {!ticket.assigned_operator_id && ticket.ticket_status !== 'closed' && (
            <button onClick={handleAssignToMe}
              className="px-2.5 py-1.5 bg-blue-500/10 hover:bg-blue-500/20 text-blue-400 rounded-lg text-xs font-medium transition-colors">
              Взять себе
            </button>
          )}

          {ticket.ticket_status !== 'closed' && (
            <>
              <button onClick={() => setShowBanConfirm(true)}
                className="px-2.5 py-1.5 bg-red-500/10 hover:bg-red-500/20 text-red-400 rounded-lg text-xs font-medium transition-colors">
                Забанить
              </button>
              <button onClick={() => setShowCloseConfirm(true)}
                className="px-2.5 py-1.5 bg-white/5 hover:bg-white/10 text-cream-100/80 rounded-lg text-xs font-medium transition-colors">
                Закрыть
              </button>
            </>
          )}
        </div>
      </div>

      {/* Messages */}
      <div className="flex-1 overflow-y-auto px-4 py-4">
        {loading ? (
          <div className="flex items-center justify-center h-full">
            <div className="text-cream-100/40 text-sm">Загрузка...</div>
          </div>
        ) : messages.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-full text-cream-100/30">
            <MessageSquare className="w-10 h-10 mb-2 opacity-40" />
            <p className="text-sm">Нет сообщений</p>
            <p className="text-xs mt-1">Напишите первое сообщение</p>
          </div>
        ) : (
          <div className="max-w-3xl mx-auto space-y-3">
            {messages.map((msg, idx) => {
              const isOp = msg.sender_type === 'admin' || msg.sender_type === 'operator';
              const showSender = idx === 0 || messages[idx - 1]?.sender_id !== msg.sender_id;
              return (
                <div key={msg.id} className={cn('flex flex-col', isOp ? 'items-end' : 'items-start')}>
                  {showSender && (
                    <div className={cn('flex items-center gap-1.5 mb-1 px-1', isOp ? 'flex-row-reverse' : '')}>
                      <div className={cn(
                        'w-5 h-5 rounded-full flex items-center justify-center text-[9px] font-bold',
                        isOp ? 'bg-gradient-to-br from-gold-500 to-coral-400 text-ink-950' : 'bg-ink-700 text-cream-100/60'
                      )}>
                        {(msg.sender_name || '?')[0]?.toUpperCase()}
                      </div>
                      <span className="text-[11px] text-cream-100/40">
                        {msg.sender_name || 'Система'} • {formatTime(msg.created_at)}
                      </span>
                    </div>
                  )}
                  <div className={cn(
                    'max-w-[80%] rounded-2xl px-3 py-2 text-sm leading-relaxed',
                    isOp
                      ? 'bg-gradient-to-br from-gold-500/20 to-coral-400/10 text-cream-50 rounded-br-md border border-gold-500/10'
                      : 'bg-ink-800/60 text-cream-100/90 rounded-bl-md border border-white/5'
                  )}>
                    <p className="whitespace-pre-wrap break-words">{msg.body}</p>
                  </div>
                </div>
              );
            })}
            <div ref={messagesEndRef} />
          </div>
        )}
      </div>

      {/* Input area */}
      <div className="border-t border-white/5 bg-ink-800/40 px-4 py-3 shrink-0">
        {/* Quick replies */}
        {showQuickReplies && (
          <div className="mb-2 p-2 bg-ink-800/60 border border-white/10 rounded-xl max-h-[180px] overflow-y-auto">
            <div className="flex items-center justify-between mb-1.5">
              <span className="text-[11px] text-cream-100/40 font-medium">Быстрые ответы</span>
              <div className="flex items-center gap-1">
                <button onClick={() => setShowAddQuickReply(!showAddQuickReply)}
                  className="text-cream-100/30 hover:text-green-400 p-0.5 transition-colors" title="Добавить свой">
                  <Plus className="w-3 h-3" />
                </button>
                <button onClick={() => { setShowQuickReplies(false); setShowAddQuickReply(false); }} className="text-cream-100/30 hover:text-cream-100/60">
                  <X className="w-3 h-3" />
                </button>
              </div>
            </div>

            {/* Add new quick reply form */}
            {showAddQuickReply && (
              <div className="mb-2 p-2 bg-white/[0.03] rounded-lg border border-white/[0.06]">
                <input value={newQrTitle} onChange={e => setNewQrTitle(e.target.value)}
                  placeholder="Название" className="w-full bg-ink-800/50 border border-white/[0.06] rounded-lg px-2.5 py-1.5 text-xs text-cream-50 placeholder-cream-100/30 outline-none mb-1.5" />
                <textarea value={newQrText} onChange={e => setNewQrText(e.target.value)}
                  placeholder="Текст ответа" rows={2} className="w-full bg-ink-800/50 border border-white/[0.06] rounded-lg px-2.5 py-1.5 text-xs text-cream-50 placeholder-cream-100/30 outline-none resize-none mb-1.5" />
                <div className="flex gap-1.5">
                  <button onClick={() => setShowAddQuickReply(false)} className="flex-1 px-2 py-1 rounded-lg border border-white/[0.06] text-cream-100/50 text-[11px] hover:text-cream-100/80 transition-colors">Отмена</button>
                  <button onClick={handleAddQuickReply} disabled={savingQr || !newQrTitle.trim() || !newQrText.trim()}
                    className="flex-1 px-2 py-1 rounded-lg bg-green-500/15 text-green-400 text-[11px] font-medium hover:bg-green-500/25 transition-colors disabled:opacity-40">
                    {savingQr ? '...' : 'Сохранить'}
                  </button>
                </div>
              </div>
            )}

            {quickMessages.length > 0 ? (
              <div className="space-y-1">
                {quickMessages.map((qm) => (
                  <button
                    key={qm.id}
                    onClick={() => handleQuickReply(qm.text)}
                    className="w-full text-left px-3 py-2 bg-white/[0.03] hover:bg-white/[0.06] rounded-lg transition-colors"
                  >
                    <p className="text-xs font-medium text-cream-100/70">{qm.title}</p>
                    <p className="text-[11px] text-cream-100/40 truncate mt-0.5">{qm.text}</p>
                  </button>
                ))}
              </div>
            ) : (
              <p className="text-[11px] text-cream-100/20 text-center py-2">Нет быстрых ответов</p>
            )}
          </div>
        )}

        <div className="flex items-end gap-2 bg-ink-800/60 border border-white/10 rounded-2xl px-3 py-2 focus-within:border-gold-500/30 transition-colors">
          {/* Quick reply toggle */}
          <div className="relative">
            <button
              onClick={() => { setShowQuickReplies(!showQuickReplies); setShowEmoji(false); setShowAddQuickReply(false); }}
              className={cn(
                'p-2 rounded-xl transition-all shrink-0',
                showQuickReplies ? 'bg-gold-500/20 text-gold-400' : 'text-cream-100/40 hover:text-cream-100/70 hover:bg-white/5'
              )}
              title="Быстрые ответы"
            >
              <Zap className="w-4 h-4" />
            </button>
          </div>

          <textarea
            ref={textareaRef}
            value={newMessage}
            onChange={handleTextareaInput}
            onKeyDown={handleKeyDown}
            placeholder="Напишите ответ..."
            className="flex-1 bg-transparent text-cream-50 text-sm placeholder-cream-100/30 resize-none outline-none min-h-[24px] max-h-[120px]"
            rows={1}
            disabled={sending}
          />

          {/* Emoji toggle */}
          <div className="relative">
            <button
              onClick={() => { setShowEmoji(!showEmoji); setShowQuickReplies(false); }}
              className={cn(
                'p-2 rounded-xl transition-all shrink-0',
                showEmoji ? 'bg-gold-500/20 text-gold-400' : 'text-cream-100/40 hover:text-cream-100/70 hover:bg-white/5'
              )}
              title="Эмодзи"
            >
              <Smile className="w-4 h-4" />
            </button>
            {showEmoji && <EmojiPicker onSelect={handleEmojiSelect} onClose={() => setShowEmoji(false)} />}
          </div>

          <button
            onClick={handleSend}
            disabled={sending || !newMessage.trim()}
            className={cn(
              'p-2 rounded-xl transition-all shrink-0',
              newMessage.trim()
                ? 'bg-gradient-to-r from-gold-500 to-coral-400 text-ink-950 shadow-lg shadow-gold-500/20 hover:shadow-gold-500/40'
                : 'bg-white/5 text-cream-100/30'
            )}
          >
            {sending ? (
              <div className="w-4 h-4 border-2 border-current border-t-transparent rounded-full animate-spin" />
            ) : (
              <Send className="w-4 h-4" />
            )}
          </button>
        </div>
        <p className="text-[10px] text-cream-100/20 mt-1.5 px-1">
          Enter — отправить • Shift+Enter — новая строка
        </p>
      </div>

      {/* Escalate confirm modal */}
      {showEscalateConfirm && (
        <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-[60]" onClick={() => setShowEscalateConfirm(false)}>
          <div className="bg-ink-800 border border-white/10 rounded-2xl p-6 max-w-sm w-full mx-4 shadow-2xl" onClick={e => e.stopPropagation()}>
            <h3 className="text-lg font-semibold text-cream-50 mb-2">Передать администратору?</h3>
            <p className="text-sm text-cream-100/60 mb-6">Билет будет передан администратору. Вы потеряете доступ к этому чату.</p>
            <div className="flex gap-3">
              <button onClick={() => setShowEscalateConfirm(false)}
                className="flex-1 py-2.5 bg-white/5 hover:bg-white/10 text-cream-100/80 rounded-xl text-sm font-medium transition-colors">
                Отмена
              </button>
              <button onClick={handleEscalate}
                className="flex-1 py-2.5 bg-orange-500/20 hover:bg-orange-500/30 text-orange-400 rounded-xl text-sm font-medium transition-colors">
                Передать
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Close ticket confirm */}
      {showCloseConfirm && (
        <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-[60]" onClick={() => setShowCloseConfirm(false)}>
          <div className="bg-ink-800 border border-white/10 rounded-2xl p-6 max-w-sm w-full mx-4 shadow-2xl" onClick={e => e.stopPropagation()}>
            <h3 className="text-lg font-semibold text-cream-50 mb-2">Закрыть билет?</h3>
            <p className="text-sm text-cream-100/60 mb-6">Клиент получит уведомление о закрытии. Вы не сможете продолжить диалог.</p>
            <div className="flex gap-3">
              <button onClick={() => setShowCloseConfirm(false)}
                className="flex-1 py-2.5 bg-white/5 hover:bg-white/10 text-cream-100/80 rounded-xl text-sm font-medium transition-colors">
                Отмена
              </button>
              <button onClick={handleCloseTicket}
                className="flex-1 py-2.5 bg-red-500/20 hover:bg-red-500/30 text-red-400 rounded-xl text-sm font-medium transition-colors">
                Закрыть
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Ban buyer confirm */}
      {showBanConfirm && (
        <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-[60]" onClick={() => setShowBanConfirm(false)}>
          <div className="bg-ink-800 border border-white/10 rounded-2xl p-6 max-w-sm w-full mx-4 shadow-2xl" onClick={e => e.stopPropagation()}>
            <h3 className="text-lg font-semibold text-cream-50 mb-2">Заблокировать клиента?</h3>
            <p className="text-sm text-cream-100/60 mb-2">{buyer.name || buyer.email}</p>
            <p className="text-sm text-cream-100/60 mb-4">Пользователь потеряет доступ к сайту.</p>
            <div className="mb-4">
              <label className="text-xs text-cream-100/60">Причина</label>
              <textarea value={banReason} onChange={(e) => setBanReason(e.target.value)} placeholder="Нарушение правил поддержки..."
                className="w-full bg-ink-800/40 border border-white/10 rounded-lg px-3 py-2 text-cream-50 placeholder-cream-100/40 resize-none mt-1" rows={2} />
            </div>
            <div className="flex gap-3">
              <button onClick={() => setShowBanConfirm(false)}
                className="flex-1 py-2.5 bg-white/5 hover:bg-white/10 text-cream-100/80 rounded-xl text-sm font-medium transition-colors">
                Отмена
              </button>
              <button onClick={handleBanBuyer} disabled={banLoading}
                className="flex-1 py-2.5 bg-red-500/20 hover:bg-red-500/30 text-red-400 rounded-xl text-sm font-medium transition-colors disabled:opacity-50">
                {banLoading ? '...' : 'Заблокировать'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function UserDetail({ userId, onClose, onUserUpdated, safeDealsEnabled = false }: {
  userId: string;
  onClose: () => void;
  onUserUpdated: () => void;
  safeDealsEnabled?: boolean;
}) {
  const [user, setUser] = useState<LegacyAny>(null);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<UserTab>('overview');
  const [listings, setListings] = useState<LegacyAnyArray>([]);
  const [reviews, setReviews] = useState<LegacyAnyArray>([]);
  const [loadingListings, setLoadingListings] = useState(false);
  const [loadingReviews, setLoadingReviews] = useState(false);
  const [banReason, setBanReason] = useState('');
  const [showBanDialog, setShowBanDialog] = useState(false);
  const [banLoading, setBanLoading] = useState(false);

  const loadUser = useCallback(async () => {
    setLoading(true);
    try {
      const data = await fetchOperatorUserDetail(userId);
      setUser(data);
    } catch {
      toast.error('Ошибка загрузки');
    } finally {
      setLoading(false);
    }
  }, [userId]);

  useEffect(() => { loadUser(); }, [loadUser]);

  const loadListings = useCallback(async () => {
    setLoadingListings(true);
    try { const data = await fetchOperatorUserListings(userId); setListings(data); }
    catch { toast.error('Ошибка загрузки объявлений'); }
    finally { setLoadingListings(false); }
  }, [userId]);

  const loadReviews = useCallback(async () => {
    setLoadingReviews(true);
    try { const data = await fetchOperatorUserReviews(userId); setReviews(data); }
    catch { toast.error('Ошибка загрузки отзывов'); }
    finally { setLoadingReviews(false); }
  }, [userId]);

  useEffect(() => {
    if (activeTab === 'listings') loadListings();
    if (activeTab === 'reviews') loadReviews();
  }, [activeTab, loadListings, loadReviews]);

  const handleBan = async (blocked: boolean) => {
    setBanLoading(true);
    try {
      await banOperatorUser(userId, blocked, banReason || undefined);
      toast.success(blocked ? 'Пользователь заблокирован' : 'Пользователь разблокирован');
      setShowBanDialog(false);
      setBanReason('');
      loadUser();
      onUserUpdated();
    } catch { toast.error('Ошибка'); }
    finally { setBanLoading(false); }
  };

  const handleBlockListing = async (listingId: string) => {
    try {
      await blockOperatorListing(listingId);
      toast.success('Объявление заблокировано');
      loadListings();
    } catch { toast.error('Ошибка'); }
  };

  const handleHideReview = async (reviewId: string) => {
    try {
      await hideOperatorReview(reviewId);
      toast.success('Отзыв скрыт');
      loadReviews();
    } catch { toast.error('Ошибка'); }
  };

  if (loading || !user?.user) {
    return (
      <div className="flex items-center justify-center h-full">
        <div className="text-cream-100/60">Загрузка...</div>
      </div>
    );
  }

  const profile = user.user;

  return (
    <div className="flex flex-col h-full">
      <div className="flex items-center justify-between p-4 border-b border-white/5 bg-ink-800/50 shrink-0">
        <div>
          <h2 className="text-lg font-semibold text-cream-50">{profile.name || profile.username}</h2>
          <p className="text-xs text-cream-100/60">{profile.email}</p>
        </div>
        <div className="flex items-center gap-2">
          <button onClick={() => setShowBanDialog(true)}
            className={cn('px-3 py-1.5 rounded-lg text-xs font-medium transition-colors',
              profile.is_blocked ? 'bg-green-500/10 text-green-400 hover:bg-green-500/20' : 'bg-red-500/10 text-red-400 hover:bg-red-500/20'
            )}>
            {profile.is_blocked ? 'Разблокировать' : 'Заблокировать'}
          </button>
          <button onClick={onClose} className="p-1.5 rounded-lg hover:bg-white/5 text-cream-100/60 hover:text-cream-50">
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      <div className="border-b border-white/5 bg-ink-800/30 shrink-0">
        <div className="flex gap-1 overflow-x-auto px-4">
          {((['overview', 'listings', 'reviews', ...(safeDealsEnabled ? ['orders'] : []), 'payments', 'spent', 'notifications', 'sessions']) as UserTab[]).map((tab) => (
            <button key={tab} onClick={() => setActiveTab(tab)}
              className={cn('px-3 py-2 text-xs font-medium border-b-2 transition-colors whitespace-nowrap',
                activeTab === tab ? 'border-white text-cream-50' : 'border-transparent text-cream-100/60 hover:text-cream-50/80'
              )}>
              {tab === 'overview' ? 'Обзор' : tab === 'listings' ? 'Объявления' : tab === 'reviews' ? 'Отзывы' : tab === 'orders' ? 'Заказы' : tab === 'payments' ? 'Платежи' : tab === 'spent' ? 'Расходы' : tab === 'notifications' ? 'Уведомления' : 'Сессии'}
            </button>
          ))}
        </div>
      </div>

      <div className="p-4 overflow-y-auto flex-1">
        {activeTab === 'overview' && (
          <div className="space-y-5">
            <div className="grid grid-cols-2 gap-3">
              <div className="p-3 bg-ink-800/30 rounded-lg">
                <p className="text-[11px] text-cream-100/40">Баланс</p>
                <p className="text-lg font-bold text-cream-50">{formatPrice(profile.balance || 0)}</p>
              </div>
              <div className="p-3 bg-ink-800/30 rounded-lg">
                <p className="text-[11px] text-cream-100/40">Удержано</p>
                <p className="text-lg font-bold text-cream-50">{formatPrice(profile.held_amount || 0)}</p>
              </div>
              <div className="p-3 bg-ink-800/30 rounded-lg">
                <p className="text-[11px] text-cream-100/40">Роль</p>
                <p className="text-lg font-bold text-cream-50">{profile.role}</p>
              </div>
              <div className="p-3 bg-ink-800/30 rounded-lg">
                <p className="text-[11px] text-cream-100/40">Статус</p>
                <p className={cn('text-lg font-bold', profile.is_blocked ? 'text-red-400' : 'text-green-400')}>
                  {profile.is_blocked ? 'Заблокирован' : 'Активен'}
                </p>
              </div>
            </div>
            <div>
              <p className="text-xs text-cream-100/40 mb-1">Контакты</p>
              <p className="text-sm text-cream-100/80">Email: {profile.email}</p>
              <p className="text-sm text-cream-100/80">Телефон: {profile.phone || '—'}</p>
            </div>
            <div>
              <p className="text-xs text-cream-100/40 mb-1">Компании</p>
              {user.companies?.length > 0 ? user.companies.map((c: LegacyAny) => (
                <div key={c.id} className="p-2 bg-ink-800/30 rounded-lg mb-1">
                  <span className="text-sm font-medium text-cream-50">{c.name}</span>
                </div>
              )) : <p className="text-sm text-cream-100/40">Нет</p>}
            </div>
          </div>
        )}

        {activeTab === 'listings' && (
          <div className="space-y-2">
            {loadingListings ? (
              <p className="text-cream-100/40 text-sm">Загрузка...</p>
            ) : listings.length === 0 ? (
              <p className="text-cream-100/40 text-sm">Нет объявлений</p>
            ) : listings.map((l: LegacyAny) => (
              <div key={l.id} className="p-3 bg-ink-800/30 rounded-lg cursor-pointer hover:bg-ink-800/50 transition-colors" onClick={() => navigate(`/product/${l.slug}`)}>
                <div className="flex items-start justify-between gap-2">
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-medium text-cream-50 truncate hover:text-gold-400 transition-colors">{l.title || 'Без названия'}</p>
                    <p className="text-xs text-cream-100/40 mt-0.5">{formatPrice(l.price || 0)}</p>
                    {l.category_name && <p className="text-[11px] text-cream-100/30 mt-0.5">{l.category_name}</p>}
                    <div className="flex items-center gap-2 mt-1">
                      <span className={cn('text-[10px] px-1.5 py-0.5 rounded',
                        l.status === 'active' || l.status === 'boosted' ? 'bg-green-500/10 text-green-400' : l.status === 'blocked' ? 'bg-red-500/10 text-red-400' : 'bg-ink-700 text-cream-100/60'
                      )}>
                        {l.status === 'active' ? 'Активно' : l.status === 'blocked' ? 'Заблокировано' : l.status === 'boosted' ? 'Продвинуто' : l.status || '—'}
                      </span>
                    </div>
                  </div>
                  {(l.status === 'active' || l.status === 'boosted') && (
                    <button onClick={(e) => { e.stopPropagation(); handleBlockListing(l.id); }}
                      className="px-2.5 py-1.5 bg-red-500/10 text-red-400 hover:bg-red-500/20 rounded-lg text-[11px] font-medium transition-colors shrink-0 flex items-center gap-1">
                      <Ban className="w-3 h-3" /> Заблокировать
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}

        {activeTab === 'reviews' && (
          <div className="space-y-2">
            {loadingReviews ? (
              <p className="text-cream-100/40 text-sm">Загрузка...</p>
            ) : reviews.length === 0 ? (
              <p className="text-cream-100/40 text-sm">Нет отзывов</p>
            ) : reviews.map((r: LegacyAny) => (
              <div key={r.id} className="p-3 bg-ink-800/30 rounded-lg">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 mb-1">
                      {r.rating && (
                        <span className="text-xs font-bold text-yellow-400">{r.rating}★</span>
                      )}
                      {r.author_name && (
                        <span className="text-[11px] text-cream-100/40">{r.author_name}</span>
                      )}
                      {r.created_at && (
                        <span className="text-[10px] text-cream-100/25">{new Date(r.created_at).toLocaleDateString('ru-RU')}</span>
                      )}
                    </div>
                    <p className="text-sm text-cream-100/80">{r.text || r.comment || '—'}</p>
                    {r.target_listing_title && (
                      <p className="text-[11px] text-cream-100/30 mt-1">К {r.target_listing_title}</p>
                    )}
                    {r.is_hidden && (
                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-red-500/10 text-red-400 mt-1 inline-block">Скрыт</span>
                    )}
                  </div>
                  {!r.is_hidden && (
                    <button onClick={() => handleHideReview(r.id)}
                      className="px-2.5 py-1.5 bg-orange-500/10 text-orange-400 hover:bg-orange-500/20 rounded-lg text-[11px] font-medium transition-colors shrink-0 flex items-center gap-1">
                      <EyeOff className="w-3 h-3" /> Скрыть
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}

        {activeTab === 'orders' && (
          <div className="space-y-2">
            {(user.orders || []).map((order: LegacyAny) => (
              <div key={order.id} className="p-3 bg-ink-800/30 rounded-lg">
                <div className="flex justify-between items-start mb-1">
                  <span className="text-sm font-medium text-cream-50">#{order.id}</span>
                  <span className={cn('text-xs px-2 py-0.5 rounded',
                    order.status === 'completed' ? 'bg-green-500/10 text-green-400' :
                    order.status === 'cancelled' ? 'bg-red-500/10 text-red-400' :
                    order.status === 'refunded' ? 'bg-orange-500/10 text-orange-400' :
                    'bg-ink-700 text-cream-100/60'
                  )}>
                    {order.status === 'completed' ? 'Завершен' : order.status === 'cancelled' ? 'Отменен' : order.status}
                  </span>
                </div>
                <p className="text-sm text-cream-100/80">{order.listing_title || '—'}</p>
                <p className="text-xs text-cream-100/40 mt-1">{formatPrice(order.price || 0)} • {order.created_at ? new Date(order.created_at).toLocaleDateString() : '—'}</p>
              </div>
            ))}
            {(user.orders || []).length === 0 && <p className="text-cream-100/40 text-sm">Нет заказов</p>}
          </div>
        )}

        {activeTab === 'payments' && (
          <div className="space-y-2">
            {(user.transactions || []).map((t: LegacyAny) => (
              <div key={t.id} className="p-3 bg-ink-800/30 rounded-lg">
                <div className="flex justify-between items-start">
                  <span className="text-sm font-medium text-cream-50">{t.type === 'payment' ? 'Платеж' : t.type === 'refund' ? 'Возврат' : t.type === 'earning' ? 'Заработок' : t.type}</span>
                  <span className={cn('font-medium text-sm', t.type === 'refund' ? 'text-green-400' : 'text-cream-50')}>{formatPrice(t.amount || 0)}</span>
                </div>
                <p className="text-xs text-cream-100/40 mt-1">{t.description || t.provider || '—'}</p>
              </div>
            ))}
            {(user.transactions || []).length === 0 && <p className="text-cream-100/40 text-sm">Нет платежей</p>}
          </div>
        )}

        {activeTab === 'spent' && (
          <div className="space-y-2">
            {(user.orders || []).filter((o: LegacyAny) => o.price > 0).map((order: LegacyAny) => (
              <div key={order.id} className="p-3 bg-ink-800/30 rounded-lg">
                <div className="flex justify-between">
                  <span className="text-cream-50 text-sm">#{order.id}</span>
                  <span className="text-cream-100/80 text-sm">{formatPrice(order.price || 0)}</span>
                </div>
                <p className="text-xs text-cream-100/60">{order.listing_title}</p>
              </div>
            ))}
            {(user.orders || []).length > 0 && (
              <div className="pt-2 border-t border-white/5 flex justify-between text-sm font-medium">
                <span className="text-cream-50">Итого</span>
                <span className="text-cream-50">{formatPrice((user.orders || []).reduce((s: number, o: LegacyAny) => s + (o.price || 0), 0))}</span>
              </div>
            )}
          </div>
        )}

        {activeTab === 'notifications' && (
          <div className="space-y-2">
            {(user.notifications || []).map((n: LegacyAny) => (
              <div key={n.id} className="p-3 bg-ink-800/30 rounded-lg">
                <div className="flex items-start justify-between">
                  <p className="text-sm text-cream-50">{n.title}</p>
                  {!n.read && <div className="w-2 h-2 bg-orange-400 rounded-full flex-shrink-0 mt-1" />}
                </div>
                <p className="text-xs text-cream-100/60 mt-1">{n.message}</p>
              </div>
            ))}
            {(user.notifications || []).length === 0 && <p className="text-cream-100/40 text-sm">Нет</p>}
          </div>
        )}

        {activeTab === 'sessions' && (
          <div className="space-y-2">
            {(user.sessions || []).map((s: LegacyAny, i: number) => (
              <div key={i} className="p-3 bg-ink-800/30 rounded-lg">
                <div className="flex items-center gap-2">
                  <Globe className="w-3 h-3 text-cream-100/40" />
                  <span className="text-sm text-cream-50">{s.ip || '—'}</span>
                </div>
                <p className="text-xs text-cream-100/60">{s.device || '—'}</p>
              </div>
            ))}
            {(user.sessions || []).length === 0 && <p className="text-cream-100/40 text-sm">Нет</p>}
          </div>
        )}
      </div>

      {showBanDialog && (
        <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-[60]" onClick={() => setShowBanDialog(false)}>
          <div className="bg-ink-800 border border-white/10 rounded-2xl p-6 max-w-sm w-full mx-4 shadow-2xl" onClick={e => e.stopPropagation()}>
            <h3 className="text-lg font-semibold text-cream-50 mb-2">
              {profile.is_blocked ? 'Разблокировать пользователя?' : 'Заблокировать пользователя?'}
            </h3>
            <p className="text-sm text-cream-100/60 mb-4">
              {profile.is_blocked
                ? 'Пользователь сможет снова пользоваться сайтом.'
                : 'Пользователь потеряет доступ к сайту.'}
            </p>
            {!profile.is_blocked && (
              <div className="mb-4">
                <label className="text-xs text-cream-100/60">Причина блокировки</label>
                <textarea value={banReason} onChange={(e) => setBanReason(e.target.value)} placeholder="Необязательно..."
                  className="w-full bg-ink-800/40 border border-white/10 rounded-lg px-3 py-2 text-cream-50 placeholder-cream-100/40 resize-none mt-1" rows={2} />
              </div>
            )}
            <div className="flex gap-3">
              <button onClick={() => setShowBanDialog(false)}
                className="flex-1 py-2.5 bg-white/5 hover:bg-white/10 text-cream-100/80 rounded-xl text-sm font-medium transition-colors">
                Отмена
              </button>
              <button onClick={() => handleBan(!profile.is_blocked)} disabled={banLoading}
                className={cn('flex-1 py-2.5 rounded-xl text-sm font-medium transition-colors disabled:opacity-50',
                  profile.is_blocked ? 'bg-green-500/20 hover:bg-green-500/30 text-green-400' : 'bg-red-500/20 hover:bg-red-500/30 text-red-400'
                )}>
                {banLoading ? '...' : profile.is_blocked ? 'Разблокировать' : 'Заблокировать'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function DisputeDetail({ dispute, onClose, onDisputeUpdated }: {
  dispute: LegacyAny;
  onClose: () => void;
  onDisputeUpdated: () => void;
}) {
  const [direction, setDirection] = useState<'to_buyer' | 'to_seller' | 'partial'>('to_buyer');
  const [partialAmount, setPartialAmount] = useState('');
  const [note, setNote] = useState('');
  const [loading, setLoading] = useState(false);
  const [noteText, setNoteText] = useState('');
  const isAuction = dispute._type === 'auction' || !!dispute.auction_id;

  const handleResolve = async () => {
    setLoading(true);
    try {
      if (isAuction) {
        if (!['to_seller', 'to_buyer'].includes(direction)) {
          toast.error('Для аукционов доступны только полные варианты');
          setLoading(false); return;
        }
        await resolveOperatorAuctionDispute(dispute.id, {
          direction: direction as 'to_seller' | 'to_buyer',
          resolution: note || undefined,
        });
      } else {
        await resolveOperatorDispute(dispute.id, {
          direction,
          ...(direction === 'partial' ? { amount: Number(partialAmount) } : {}),
          note,
        });
      }
      toast.success('Спор разрешён');
      onDisputeUpdated();
      onClose();
    } catch (e: LegacyAny) {
      toast.error(e?.message ?? 'Ошибка');
    } finally {
      setLoading(false);
    }
  };

  const handleEscalate = async () => {
    setLoading(true);
    try {
      await escalateAuctionDispute(dispute.id, note || 'Эскалация на администратора');
      toast.success('Спор передан администратору');
      onDisputeUpdated();
      onClose();
    } catch (e: LegacyAny) {
      toast.error(e?.message ?? 'Ошибка эскалации');
    } finally {
      setLoading(false);
    }
  };

  const handleAssign = async () => {
    setLoading(true);
    try {
      await assignAuctionDispute(dispute.id);
      toast.success('Спор взят в работу');
      onDisputeUpdated();
    } catch (e: LegacyAny) {
      toast.error(e?.message ?? 'Ошибка');
    } finally {
      setLoading(false);
    }
  };

  const handleAddNote = async () => {
    if (!noteText.trim()) return;
    setLoading(true);
    try {
      await addAuctionDisputeNote(dispute.id, noteText.trim());
      setNoteText('');
      toast.success('Заметка добавлена');
      onDisputeUpdated();
    } catch (e: LegacyAny) {
      toast.error(e?.message ?? 'Ошибка');
    } finally {
      setLoading(false);
    }
  };

  const statusLabel: Record<string, string> = {
    open: 'Открыт', pending: 'Ожидает ответа', escalated: 'Эскалация', resolved: 'Решён',
    disputed: 'В споре', refunded: 'Возвращён', completed: 'Разрешён',
  };

  return (
    <div className="flex flex-col h-full">
      <div className="flex items-center justify-between p-4 border-b border-white/5 bg-ink-800/50 shrink-0">
        <h2 className="text-lg font-semibold text-cream-50">Спор #{String(dispute.id).slice(0,8)}</h2>
        <button onClick={onClose} className="p-1.5 rounded-lg hover:bg-white/5 text-cream-100/60 hover:text-cream-50">
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="p-4 overflow-y-auto flex-1 space-y-4">
        <div className="grid grid-cols-2 gap-3">
          <div><p className="text-[11px] text-cream-100/40">Тип</p><p className="text-cream-50">{isAuction ? 'Аукцион' : 'Заказ'}</p></div>
          <div><p className="text-[11px] text-cream-100/40">Сумма</p><p className="text-cream-50">{formatPrice(dispute.price || dispute.auction_price || 0)}</p></div>
          <div><p className="text-[11px] text-cream-100/40">Статус</p>
            <span className={cn('text-xs px-2 py-0.5 rounded', DISPUTE_BADGES[dispute.status] || DISPUTE_BADGES.open)}>
              {statusLabel[dispute.status] || dispute.status}
            </span>
          </div>
          <div><p className="text-[11px] text-cream-100/40">Дата</p><p className="text-cream-50">{dispute.created_at ? new Date(dispute.created_at).toLocaleDateString() : '—'}</p></div>
          {dispute.opened_by_name && (
            <div><p className="text-[11px] text-cream-100/40">Открыл</p><p className="text-cream-50">{dispute.opened_by_name}</p></div>
          )}
          {dispute.assigned_to_name && (
            <div><p className="text-[11px] text-cream-100/40">Ответственный</p><p className="text-cream-50">{dispute.assigned_to_name}</p></div>
          )}
        </div>

        {dispute.reason && (
          <div><p className="text-xs text-cream-100/40 mb-1">Причина</p><p className="text-sm text-cream-100/80">{dispute.reason}</p></div>
        )}

        {isAuction && dispute.notes && (
          <div><p className="text-xs text-cream-100/40 mb-1">Заметки</p>
            <p className="text-sm text-cream-100/70 whitespace-pre-wrap bg-ink-800/30 rounded-lg p-2">{dispute.notes}</p>
          </div>
        )}

        {/* Staff actions (only for open/pending/escalated disputes) */}
        {dispute.status !== 'resolved' && (
          <div className="space-y-3 pt-3 border-t border-white/5">
            <p className="text-sm font-medium text-cream-50">Действия</p>

            {isAuction && !dispute.assigned_to && (
              <button onClick={handleAssign} disabled={loading}
                className="w-full px-4 py-2 bg-ink-700 hover:bg-ink-600 text-cream-50 rounded-lg text-sm transition-colors">
                Взять в работу
              </button>
            )}

            {!isAuction && (
              <div className="space-y-2">
                {[
                  ['to_seller', 'В пользу продавца', 'Средства остаются у продавца'],
                  ['to_buyer', 'В пользу покупателя', 'Полный возврат'],
                  ['partial', 'Частичный возврат', 'Разделить сумму'],
                ].map(([v, label, desc]) => (
                  <label key={v} className="flex items-center gap-3 p-3 bg-ink-800/30 rounded-lg cursor-pointer">
                    <input type="radio" name="direction" checked={direction === v}
                      onChange={() => setDirection(v as LegacyAny)} className="accent-ink-700" />
                    <div>
                      <span className="text-sm text-cream-50">{label}</span>
                      <p className="text-xs text-cream-100/60">{desc}</p>
                    </div>
                  </label>
                ))}
              </div>
            )}

            {isAuction && (
              <div className="space-y-2">
                {[
                  ['to_seller', 'В пользу продавца', 'Средства продавцу'],
                  ['to_buyer', 'В пользу покупателя', 'Возврат победителю'],
                ].map(([v, label, desc]) => (
                  <label key={v} className="flex items-center gap-3 p-3 bg-ink-800/30 rounded-lg cursor-pointer">
                    <input type="radio" name="direction" checked={direction === v}
                      onChange={() => setDirection(v as LegacyAny)} className="accent-ink-700" />
                    <div>
                      <span className="text-sm text-cream-50">{label}</span>
                      <p className="text-xs text-cream-100/60">{desc}</p>
                    </div>
                  </label>
                ))}
              </div>
            )}

            {!isAuction && direction === 'partial' && (
              <div>
                <label className="text-xs text-cream-100/60">Сумма возврата</label>
                <input type="number" value={partialAmount} onChange={(e) => setPartialAmount(e.target.value)}
                  placeholder="0.00" className="w-full bg-ink-800/40 border border-white/10 rounded-lg px-3 py-2 text-cream-50 placeholder-cream-100/40 mt-1" />
              </div>
            )}

            <div>
              <label className="text-xs text-cream-100/60">Примечание</label>
              <textarea value={note} onChange={(e) => setNote(e.target.value)} placeholder="..."
                className="w-full bg-ink-800/40 border border-white/10 rounded-lg px-3 py-2 text-cream-50 placeholder-cream-100/40 resize-none mt-1" rows={2} />
            </div>
          </div>
        )}

        {/* Notes section for auction disputes */}
        {isAuction && (
          <div className="pt-3 border-t border-white/5">
            <p className="text-sm font-medium text-cream-50 mb-2">Добавить заметку</p>
            <textarea value={noteText} onChange={(e) => setNoteText(e.target.value)} placeholder="Внутренняя заметка..."
              className="w-full bg-ink-800/40 border border-white/10 rounded-lg px-3 py-2 text-cream-50 placeholder-cream-100/40 resize-none" rows={2} />
            <button onClick={handleAddNote} disabled={loading || !noteText.trim()}
              className="mt-2 px-4 py-1.5 bg-ink-700 hover:bg-ink-600 text-cream-50 rounded-lg text-xs transition-colors disabled:opacity-50">
              Добавить
            </button>
          </div>
        )}
      </div>

      {dispute.status !== 'resolved' && (
        <div className="p-4 border-t border-white/5 bg-ink-800/50 flex gap-3 shrink-0">
          <button onClick={onClose} className="flex-1 px-4 py-2 bg-ink-700 hover:bg-ink-600 text-cream-50 rounded-lg text-sm transition-colors">Отмена</button>
          {isAuction && dispute.status !== 'escalated' && (
            <button onClick={handleEscalate} disabled={loading}
              className="px-4 py-2 bg-orange-600/80 hover:bg-orange-500/80 text-cream-50 rounded-lg text-sm transition-colors disabled:opacity-50">
              {loading ? '...' : 'Эскалация'}
            </button>
          )}
          <button onClick={handleResolve} disabled={loading}
            className="flex-1 px-4 py-2 bg-white/10 hover:bg-white/20 text-cream-50 rounded-lg text-sm transition-colors disabled:opacity-50">
            {loading ? '...' : 'Разрешить'}
          </button>
        </div>
      )}
    </div>
  );
}

function TicketCard({ ticket, onClick, isSelected }: {
  ticket: LegacyAny;
  onClick: () => void;
  isSelected?: boolean;
}) {
  const buyer = ticket.buyer || {};
  const status = ticket.ticket_status || 'open';
  const shortId = String(ticket.id).slice(0, 8);

  const dotColor: Record<string, string> = {
    open: 'bg-green-400',
    answered: 'bg-yellow-400',
    closed: 'bg-red-400',
  };

  function timeAgo(dateStr: string) {
    if (!dateStr) return '';
    const d = new Date(dateStr);
    const diffMs = Date.now() - d.getTime();
    const diffMin = Math.floor(diffMs / 60000);
    if (diffMin < 1) return 'сейчас';
    if (diffMin < 60) return diffMin + 'м';
    const diffH = Math.floor(diffMin / 60);
    if (diffH < 24) return diffH + 'ч';
    return Math.floor(diffH / 24) + 'д';
  }

  return (
    <div onClick={onClick}
      className={cn(
        'flex items-center gap-3 px-3 py-3 cursor-pointer transition-all duration-100 border-l-2 group',
        isSelected ? 'bg-white/[0.06] border-l-gold-400' : 'border-l-transparent hover:bg-white/[0.03]'
      )}>
      <div className="shrink-0">
        <div className={cn('w-2 h-2 rounded-full', dotColor[status], status !== 'closed' && 'animate-pulse')} />
      </div>
      <div className="flex-1 min-w-0">
        <div className="flex items-baseline gap-2">
          <span className="text-xs font-bold text-cream-50 font-mono">#{shortId}</span>
          <span className="text-xs text-cream-100/70 truncate">{ticket.subject || 'Без темы'}</span>
        </div>
        <div className="flex items-center gap-2 mt-0.5">
          <span className="text-[11px] text-cream-100/40">{buyer.name || buyer.email || '—'}</span>
        </div>
      </div>
      <div className="text-right shrink-0">
        <span className="text-[11px] text-cream-100/25 tabular-nums block">{timeAgo(ticket.created_at)}</span>
      </div>
    </div>
  );
}

function ComplaintDetail({ complaint, onClose, onResolved }: {
  complaint: LegacyAny;
  onClose: () => void;
  onResolved: () => void;
}) {
  const [action, setAction] = useState<string>('');
  const [comment, setComment] = useState('');
  const [loading, setLoading] = useState(false);

  const isReview = complaint._type === 'review';
  const actions = getComplaintActions(complaint.target_type);

  const handleResolve = async () => {
    if (isReview) {
      if (!action) { toast.error('Выберите действие'); return; }
      if (!window.confirm(`Подтвердите решение по отзыву: «${action}».`)) return;
      setLoading(true);
      try {
        await resolveOperatorReviewComplaint(complaint.id, action as 'keep' | 'hide' | 'delete');
        toast.success('Жалоба решена');
        onResolved();
        onClose();
      } catch { toast.error('Ошибка'); }
      finally { setLoading(false); }
    } else {
      if (!action) { toast.error('Выберите действие'); return; }
      const selected = actions.find((a) => a.value === action);
      if (selected && !window.confirm(`Подтвердите действие: «${selected.label}». Жалоба будет закрыта.`)) return;
      setLoading(true);
      try {
        await resolveComplaint(complaint.id, action, comment || undefined);
        toast.success('Жалоба решена');
        onResolved();
        onClose();
      } catch (e) {
        toast.error(getErrorMessage(e, 'Не удалось решить жалобу'));
      }
      finally { setLoading(false); }
    }
  };

  return (
    <div className="flex flex-col h-full">
      <div className="flex items-center justify-between p-4 border-b border-white/5 bg-ink-800/50 shrink-0">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="text-lg font-semibold text-cream-50">Жалоба #{complaint.id}</h2>
            <span className={cn('text-[10px] px-2 py-0.5 rounded',
              isReview ? 'bg-purple-500/10 text-purple-400' : 'bg-blue-500/10 text-blue-400'
            )}>
              {isReview ? 'На отзыв' : targetTypeLabel(complaint.target_type)}
            </span>
          </div>
          <p className="text-xs text-cream-100/40 mt-0.5">
            {complaint.created_at ? new Date(complaint.created_at).toLocaleString('ru-RU') : '—'}
          </p>
        </div>
        <button onClick={onClose} className="p-1.5 rounded-lg hover:bg-white/5 text-cream-100/60 hover:text-cream-50">
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="p-4 overflow-y-auto flex-1 space-y-4">
        <div className="grid grid-cols-2 gap-3">
          <div className="p-3 bg-ink-800/30 rounded-lg">
            <p className="text-[11px] text-cream-100/40">Статус</p>
            <p className={cn('text-sm font-medium', complaint.status === 'pending' ? 'text-yellow-400' : 'text-green-400')}>
              {complaint.status === 'pending' ? 'Ожидает' : 'Решено'}
            </p>
          </div>
          {complaint.target_type && (
            <div className="p-3 bg-ink-800/30 rounded-lg">
              <p className="text-[11px] text-cream-100/40">Тип</p>
              <p className="text-sm font-medium text-cream-50">{targetTypeLabel(complaint.target_type)}</p>
            </div>
          )}
          {complaint.target_name && (
            <div className="p-3 bg-ink-800/30 rounded-lg">
              <p className="text-[11px] text-cream-100/40">На кого</p>
              <p className="text-sm font-medium text-cream-50">{complaint.target_name}</p>
            </div>
          )}
          {complaint.reporter_name && (
            <div className="p-3 bg-ink-800/30 rounded-lg">
              <p className="text-[11px] text-cream-100/40">От кого</p>
              <p className="text-sm font-medium text-cream-50">{complaint.reporter_name}</p>
            </div>
          )}
        </div>

        <div>
          <p className="text-xs text-cream-100/40 mb-1">Причина</p>
          <p className="text-sm text-cream-100/80 bg-ink-800/30 p-3 rounded-lg">{complaint.reason || 'Не указана'}</p>
        </div>

        {complaint.details && (
          <div>
            <p className="text-xs text-cream-100/40 mb-1">Детали</p>
            <p className="text-sm text-cream-100/80 bg-ink-800/30 p-3 rounded-lg whitespace-pre-wrap">{complaint.details}</p>
          </div>
        )}

        {complaint.target_listing_title && (
          <div>
            <p className="text-xs text-cream-100/40 mb-1">Объявление</p>
            <p className="text-sm text-cream-100/80">{complaint.target_listing_title}</p>
          </div>
        )}

        {complaint.target_review_text && (
          <div>
            <p className="text-xs text-cream-100/40 mb-1">Отзыв</p>
            <p className="text-sm text-cream-100/80 bg-ink-800/30 p-3 rounded-lg">{complaint.target_review_text}</p>
          </div>
        )}

        {complaint.target_reply_text && (
          <div>
            <p className="text-xs text-cream-100/40 mb-1">
              Комментарий{complaint.target_reply_author ? ` — ${complaint.target_reply_author}` : ''}
            </p>
            <p className="text-sm text-cream-100/80 bg-ink-800/30 p-3 rounded-lg whitespace-pre-wrap">{complaint.target_reply_text}</p>
          </div>
        )}

        {complaint.status === 'pending' && (
          <div className="space-y-3 pt-3 border-t border-white/5">
            <p className="text-sm font-medium text-cream-50">Решение</p>
            {isReview ? (
              <div className="space-y-2">
                {[
                  ['keep', 'Оставить отзыв', 'Жалоба не обоснована'],
                  ['hide', 'Скрыть отзыв', 'Отзыв скрыт от пользователей'],
                  ['delete', 'Удалить отзыв', 'Полное удаление отзыва'],
                ].map(([v, label, desc]) => (
                  <label key={v} className="flex items-center gap-3 p-3 bg-ink-800/30 rounded-lg cursor-pointer hover:bg-ink-800/50 transition-colors">
                    <input type="radio" name="action" checked={action === v}
                      onChange={() => setAction(v)} className="accent-ink-700" />
                    <div>
                      <span className="text-sm text-cream-50">{label}</span>
                      <p className="text-xs text-cream-100/60">{desc}</p>
                    </div>
                  </label>
                ))}
              </div>
            ) : (
              <div className="space-y-2">
                {actions.map(({ value, label, desc }) => (
                  <label key={value} className="flex items-center gap-3 p-3 bg-ink-800/30 rounded-lg cursor-pointer hover:bg-ink-800/50 transition-colors">
                    <input type="radio" name="action" checked={action === value}
                      onChange={() => setAction(value)} className="accent-ink-700" />
                    <div>
                      <span className="text-sm text-cream-50">{label}</span>
                      <p className="text-xs text-cream-100/60">{desc}</p>
                    </div>
                  </label>
                ))}
              </div>
            )}

            <div>
              <label className="text-xs text-cream-100/60">Комментарий модератора</label>
              <textarea value={comment} onChange={(e) => setComment(e.target.value)} placeholder="Необязательно..."
                className="w-full bg-ink-800/40 border border-white/10 rounded-lg px-3 py-2 text-cream-50 placeholder-cream-100/40 resize-none mt-1" rows={3} />
            </div>
          </div>
        )}

        {complaint.moderator_comment && (
          <div>
            <p className="text-xs text-cream-100/40 mb-1">Комментарий модератора</p>
            <p className="text-sm text-cream-100/80 bg-ink-800/30 p-3 rounded-lg">{complaint.moderator_comment}</p>
          </div>
        )}
      </div>

      {complaint.status === 'pending' && (
        <div className="p-4 border-t border-white/5 bg-ink-800/50 flex gap-3 shrink-0">
          <button onClick={onClose} className="flex-1 px-4 py-2.5 bg-ink-700 hover:bg-ink-600 text-cream-50 rounded-xl text-sm font-medium transition-colors">
            Отмена
          </button>
          <button onClick={handleResolve} disabled={loading || !action}
            className="flex-1 px-4 py-2.5 bg-white/10 hover:bg-white/20 text-cream-50 rounded-xl text-sm font-medium transition-colors disabled:opacity-40">
            {loading ? '...' : 'Применить'}
          </button>
        </div>
      )}
    </div>
  );
}

export default function OperatorPanelPage() {
  const { isOperator, isAdmin } = useAuth();
  useSEO({ title: 'Панель оператора — OkiOk', noindex: true });

  const [activeTab, setActiveTab] = useState<Tab>('tickets');
  const [ticketFilter, setTicketFilter] = useState<TicketFilter>('all');
  const [stats, setStats] = useState<LegacyAny>(null);
  const [tickets, setTickets] = useState<LegacyAnyArray>([]);
  const [users, setUsers] = useState<LegacyAnyArray>([]);
  const [disputes, setDisputes] = useState<LegacyAnyArray>([]);
  const [auctionDisputes, setAuctionDisputes] = useState<LegacyAnyArray>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedTicket, setSelectedTicket] = useState<LegacyAny>(null);
  const [selectedUser, setSelectedUser] = useState<LegacyAny>(null);
  const [selectedDispute, setSelectedDispute] = useState<LegacyAny>(null);
  const [quickMessages, setQuickMessages] = useState<QuickMessage[]>([]);
  const [complaints, setComplaints] = useState<LegacyAnyArray>([]);
  const [reviewComplaints, setReviewComplaints] = useState<LegacyAnyArray>([]);
  const [complaintTab, setComplaintTab] = useState<ComplaintTab>('all');
  const [selectedComplaint, setSelectedComplaint] = useState<LegacyAny>(null);
  // Безопасные сделки выключены по умолчанию: вкладка «Споры» не нужна,
  // пока в админке явно не включён эскроу.
  const [safeDealsEnabled, setSafeDealsEnabled] = useState(false);

  useEffect(() => {
    fetchSiteSettings()
      .then((st) => setSafeDealsEnabled(st?.safe_deals_enabled === true))
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (!isOperator && !isAdmin) { navigate(withReturnUrl('/operator')); return; }
    loadData();
  }, [isOperator, isAdmin]);

  const loadData = async () => {
    setLoading(true);
    try {
      const [statsData, ticketsData, usersData, disputesData, auctionDisputesData, qmData, complaintsData, rcData] = await Promise.all([
        fetchOperatorStats(),
        fetchSupportTickets(),
        fetchOperatorUsers(),
        fetchOperatorDisputes(),
        fetchOperatorAuctionDisputes(),
        fetchQuickMessages(),
        fetchOperatorComplaints(),
        fetchOperatorReviewComplaints(),
      ]);
      setStats(statsData);
      setTickets(ticketsData);
      setUsers(usersData);
      setDisputes(disputesData);
      setAuctionDisputes(auctionDisputesData);
      setQuickMessages(qmData.filter(q => q.is_active));
      setComplaints(complaintsData);
      setReviewComplaints(rcData);
    } catch {
      toast.error('Ошибка загрузки');
    } finally {
      setLoading(false);
    }
  };

  const newTickets = tickets.filter((t) => (t.ticket_status || '') === 'open');
  const openTickets = tickets.filter((t) => (t.ticket_status || '') === 'answered');
  const closedTickets = tickets.filter((t) => (t.ticket_status || '') === 'closed');

  const filteredTickets = tickets.filter((t) => {
    if (ticketFilter === 'new') return t.ticket_status === 'open';
    if (ticketFilter === 'open') return t.ticket_status === 'answered';
    if (ticketFilter === 'closed') return t.ticket_status === 'closed';
    return true;
  }).filter((t) => {
    if (!searchQuery) return true;
    const q = searchQuery.toLowerCase();
    const buyer = t.buyer || {};
    return (
      String(t.id).includes(q) ||
      (t.subject || '').toLowerCase().includes(q) ||
      (buyer.name || '').toLowerCase().includes(q) ||
      (buyer.email || '').toLowerCase().includes(q)
    );
  }).sort((a, b) => {
    const da = new Date(a.created_at || 0).getTime();
    const db = new Date(b.created_at || 0).getTime();
    return db - da;
  });

  const filteredUsers = users.filter((u) =>
    !searchQuery || u.name?.toLowerCase().includes(searchQuery.toLowerCase()) || u.email?.toLowerCase().includes(searchQuery.toLowerCase())
  );

  const filteredDisputes = [
    ...disputes.map(d => ({ ...d, _type: 'order' as const })),
    ...auctionDisputes.map(d => ({ ...d, _type: 'auction' as const })),
  ].filter((d) =>
    !searchQuery ||
    String(d.id).includes(searchQuery) ||
    String(d.order_id || '').includes(searchQuery) ||
    String(d.auction_id || '').includes(searchQuery) ||
    String(d.reason || '').toLowerCase().includes(searchQuery.toLowerCase())
  ).sort((a, b) => new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime());

  const handleViewUser = async (userId: string) => {
    const found = users.find((u: LegacyAny) => u.id === userId);
    if (found) {
      setActiveTab('users');
      setSelectedUser(found);
      setSelectedTicket(null);
    } else {
      setActiveTab('users');
      setSelectedUser({ id: userId });
      setSelectedTicket(null);
    }
  };

  return (
    <div className="h-screen flex overflow-hidden" style={{ background: 'var(--surface)', color: 'var(--text)' }}>
      {/* ===== LEFT SIDEBAR ===== */}
      <div
        className="w-[220px] flex flex-col shrink-0"
        style={{ borderRight: '1px solid var(--outline)', background: 'var(--card)' }}
      >
        {/* Logo */}
        <div className="px-4 py-4 shrink-0" style={{ borderBottom: '1px solid var(--outline)' }}>
          <div className="flex items-center gap-2.5">
            <div
              className="w-8 h-8 rounded-xl flex items-center justify-center"
              style={{ background: 'var(--primary-container)', color: 'var(--on-container)' }}
            >
              <Headphones className="w-4 h-4" />
            </div>
            <div>
              <h1 className="text-sm font-bold text-cream-50 leading-none">Поддержка</h1>
              <p className="text-[10px] text-cream-100/30 mt-0.5">Панель оператора</p>
            </div>
          </div>
        </div>

        {/* Nav */}
        <nav className="px-2 py-3 space-y-0.5 shrink-0">
          {([
            { key: 'tickets' as Tab, label: 'Обращения', icon: MessageSquare, badge: newTickets.length },
            { key: 'users' as Tab, label: 'Пользователи', icon: Users },
            ...(safeDealsEnabled ? [{ key: 'disputes' as Tab, label: 'Споры', icon: AlertTriangle, badge: disputes.length + auctionDisputes.length }] : []),
            { key: 'complaints' as Tab, label: 'Жалобы', icon: AlertTriangle, badge: complaints.filter((c: LegacyAny) => c.status === 'pending').length },
          ]).map((item) => (
            <button key={item.key} onClick={() => { setActiveTab(item.key); setSearchQuery(''); setSelectedTicket(null); setSelectedUser(null); setSelectedDispute(null); setSelectedComplaint(null); setComplaintTab('all'); }}
              className={cn(
                'w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-sm font-medium transition-all',
                activeTab === item.key
                  ? 'bg-white/[0.06] text-cream-50'
                  : 'text-cream-100/40 hover:text-cream-100/70 hover:bg-white/[0.03]'
              )}>
              <item.icon className="w-4 h-4 shrink-0" />
              <span className="flex-1 text-left">{item.label}</span>
              {item.badge ? item.badge > 0 ? (
                <span className={cn(
                  'min-w-[18px] h-[18px] flex items-center justify-center rounded-full text-[10px] font-bold px-1',
                  item.key === 'tickets' ? 'bg-green-500/20 text-green-400' : 'bg-orange-500/20 text-orange-400'
                )}>
                  {item.badge}
                </span>
              ) : null : null}
            </button>
          ))}
        </nav>

        {/* Stats */}
        {stats && (
          <div className="px-3 py-3 border-t border-white/[0.04] mt-auto shrink-0">
            <p className="text-[10px] font-semibold text-cream-100/20 uppercase tracking-wider mb-2.5 px-1">Статистика</p>
            <div className="space-y-1.5">
              <div className="flex items-center justify-between px-2 py-1.5 rounded-lg hover:bg-white/[0.03] transition-colors">
                <span className="text-[11px] text-cream-100/40">Всего обращений</span>
                <span className="text-xs font-bold text-cream-50 tabular-nums">{stats.totalTickets ?? 0}</span>
              </div>
              <div className="flex items-center justify-between px-2 py-1.5 rounded-lg hover:bg-white/[0.03] transition-colors">
                <span className="text-[11px] text-cream-100/40">Открытых</span>
                <span className="text-xs font-bold text-green-400 tabular-nums">{stats.openTickets ?? 0}</span>
              </div>
              <div className="flex items-center justify-between px-2 py-1.5 rounded-lg hover:bg-white/[0.03] transition-colors">
                <span className="text-[11px] text-cream-100/40">Пользователей</span>
                <span className="text-xs font-bold text-cream-50 tabular-nums">{stats.totalUsers ?? 0}</span>
              </div>
              <div className="flex items-center justify-between px-2 py-1.5 rounded-lg hover:bg-white/[0.03] transition-colors">
                <span className="text-[11px] text-cream-100/40">Споров</span>
                <span className="text-xs font-bold text-orange-400 tabular-nums">{stats.disputes ?? 0}</span>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* ===== MIDDLE + RIGHT ===== */}
      <div className="flex-1 flex overflow-hidden">
        {loading ? (
          <div className="flex items-center justify-center w-full">
            <div className="text-cream-100/60">Загрузка...</div>
          </div>
        ) : activeTab === 'tickets' ? (
          <>
            {/* Middle: ticket list */}
            <div
              className="w-[380px] border-r border-white/[0.04] flex flex-col overflow-hidden shrink-0"
              style={{ background: 'var(--low)' }}
            >
              {/* Search */}
              <div className="px-4 pt-4 pb-3 shrink-0">
                <div className="relative">
                  <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-cream-100/25" />
                  <input type="text" placeholder="Поиск обращений..." value={searchQuery} onChange={(e) => setSearchQuery(e.target.value)}
                    className="w-full bg-white/[0.03] border border-white/[0.05] rounded-xl pl-9 pr-3 py-2.5 text-xs text-cream-100/80 placeholder-cream-100/20 focus:border-white/[0.1] focus:bg-white/[0.05] outline-none transition-all" />
                </div>
              </div>

              {/* Filter pills */}
              <div className="px-4 pb-3 flex gap-2 shrink-0">
                {([
                  ['all', 'Все', tickets.length],
                  ['new', 'Новые', newTickets.length],
                  ['open', 'В работе', openTickets.length],
                  ['closed', 'Закрыто', closedTickets.length],
                ] as const).map(([key, label, count]) => (
                  <button key={key} onClick={() => setTicketFilter(key)}
                    className={cn(
                      'flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[11px] font-medium transition-all whitespace-nowrap',
                      ticketFilter === key
                        ? key === 'new' ? 'bg-green-500/15 text-green-400 border border-green-500/20'
                          : key === 'open' ? 'bg-yellow-500/15 text-yellow-400 border border-yellow-500/20'
                          : key === 'closed' ? 'bg-red-500/15 text-red-400 border border-red-500/20'
                          : 'bg-white/10 text-cream-50 border border-white/10'
                        : 'text-cream-100/30 hover:text-cream-100/50 hover:bg-white/[0.03] border border-transparent'
                    )}>
                    {label}
                    <span className="tabular-nums opacity-60">{count}</span>
                  </button>
                ))}
              </div>

              {/* Ticket list */}
              <div className="flex-1 overflow-y-auto">
                {filteredTickets.length === 0 ? (
                  <div className="flex flex-col items-center justify-center py-16 text-cream-100/20">
                    <MessageSquare className="w-8 h-8 mb-2 opacity-40" />
                    <p className="text-xs">Нет обращений</p>
                  </div>
                ) : (
                  filteredTickets.map((ticket) => (
                    <TicketCard
                      key={ticket.id}
                      ticket={ticket}
                      isSelected={selectedTicket?.id === ticket.id}
                      onClick={() => setSelectedTicket(ticket)}
                    />
                  ))
                )}
              </div>
            </div>

            {/* Right: chat or empty state */}
            <div className="flex-1 flex flex-col overflow-hidden">
              {selectedTicket ? (
                <ChatView ticket={selectedTicket} onTicketUpdated={loadData} quickMessages={quickMessages} onQuickMessagesUpdated={setQuickMessages} onViewUser={handleViewUser} />
              ) : (
                <div className="flex-1 flex items-center justify-center text-cream-100/15">
                  <div className="text-center">
                    <MessageSquare className="w-16 h-16 mx-auto mb-4 opacity-20" />
                    <p className="text-sm font-medium text-cream-100/25">Выберите обращение</p>
                    <p className="text-xs text-cream-100/15 mt-1">из списка слева для начала работы</p>
                  </div>
                </div>
              )}
            </div>
          </>
        ) : activeTab === 'users' ? (
          <>
            <div
              className="w-[380px] border-r border-white/[0.04] flex flex-col overflow-hidden shrink-0"
              style={{ background: 'var(--low)' }}
            >
              <div className="px-4 pt-4 pb-3 shrink-0">
                <div className="relative">
                  <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-cream-100/25" />
                  <input type="text" placeholder="Поиск пользователей..." value={searchQuery} onChange={(e) => setSearchQuery(e.target.value)}
                    className="w-full bg-white/[0.03] border border-white/[0.05] rounded-xl pl-9 pr-3 py-2.5 text-xs text-cream-100/80 placeholder-cream-100/20 focus:border-white/[0.1] focus:bg-white/[0.05] outline-none transition-all" />
                </div>
              </div>
              <div className="flex-1 overflow-y-auto">
                {filteredUsers.length === 0 ? (
                  <div className="text-center py-16 text-cream-100/20 text-xs">Не найдены</div>
                ) : (
                  filteredUsers.map((u) => (
                    <div key={u.id} onClick={() => setSelectedUser(u)}
                      className="flex items-center gap-3 px-4 py-3 cursor-pointer hover:bg-white/[0.03] border-l-2 border-l-transparent transition-all">
                      <div className="w-9 h-9 rounded-full bg-ink-700/80 flex items-center justify-center text-sm text-cream-100/60 font-bold shrink-0">
                        {(u.name || u.email || '?')[0]?.toUpperCase()}
                      </div>
                      <div className="flex-1 min-w-0">
                        <p className="text-sm text-cream-50 truncate">{u.name || u.username}</p>
                        <p className="text-[11px] text-cream-100/35 truncate">{u.email}</p>
                      </div>
                      <span className="text-[11px] text-cream-100/25 shrink-0 tabular-nums">{formatPrice(u.balance || 0)}</span>
                    </div>
                  ))
                )}
              </div>
            </div>
            <div className="flex-1 flex flex-col overflow-hidden">
              {selectedUser ? (
                <UserDetail userId={selectedUser.id} onClose={() => setSelectedUser(null)} onUserUpdated={loadData} safeDealsEnabled={safeDealsEnabled} />
              ) : (
                <div className="flex-1 flex items-center justify-center text-cream-100/15">
                  <div className="text-center">
                    <Users className="w-16 h-16 mx-auto mb-4 opacity-20" />
                    <p className="text-sm font-medium text-cream-100/25">Выберите пользователя</p>
                  </div>
                </div>
              )}
            </div>
          </>
        ) : activeTab === 'disputes' ? (
          <>
            <div
              className="w-[380px] border-r border-white/[0.04] flex flex-col overflow-hidden shrink-0"
              style={{ background: 'var(--low)' }}
            >
              <div className="px-4 pt-4 pb-3 shrink-0">
                <div className="relative">
                  <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-cream-100/25" />
                  <input type="text" placeholder="Поиск споров..." value={searchQuery} onChange={(e) => setSearchQuery(e.target.value)}
                    className="w-full bg-white/[0.03] border border-white/[0.05] rounded-xl pl-9 pr-3 py-2.5 text-xs text-cream-100/80 placeholder-cream-100/20 focus:border-white/[0.1] focus:bg-white/[0.05] outline-none transition-all" />
                </div>
              </div>
              <div className="flex-1 overflow-y-auto">
                {filteredDisputes.length === 0 ? (
                  <div className="text-center py-16 text-cream-100/20 text-xs">Нет споров</div>
                ) : (
                  filteredDisputes.map((d) => (
                    <div key={d.id} onClick={() => setSelectedDispute(d)}
                      className="flex items-center gap-3 px-4 py-3 cursor-pointer hover:bg-white/[0.03] border-l-2 border-l-transparent transition-all">
                      <div className="flex-1 min-w-0">
                        <div className="flex items-baseline gap-2">
                          <span className="text-sm font-medium text-cream-50">#{String(d.id).slice(0,8)}</span>
                          <span className="text-[11px] text-cream-100/40">
                            {d._type === 'auction' ? `Аукцион` : `Заказ #${d.order_id}`}
                          </span>
                        </div>
                        <p className="text-xs text-cream-100/35 mt-0.5 truncate">
                          {d._type === 'auction' ? (d.auction_title || d.auction_id) : (d.listing_title || d.order_id)}
                        </p>
                      </div>
                      <span className={cn('text-[11px] px-2 py-0.5 rounded shrink-0', DISPUTE_BADGES[d.status] || DISPUTE_BADGES.open)}>
                        {d.status === 'open' ? 'Открыт' : d.status === 'pending' ? 'Ожидает' : d.status === 'escalated' ? 'Эскалация' : d.status === 'resolved' ? 'Решён' : d.status === 'disputed' ? 'Спор' : d.status === 'refunded' ? 'Возврат' : 'Разрешён'}
                      </span>
                    </div>
                  ))
                )}
              </div>
            </div>
            <div className="flex-1 flex flex-col overflow-hidden">
              {selectedDispute ? (
                <DisputeDetail dispute={selectedDispute} onClose={() => setSelectedDispute(null)} onDisputeUpdated={loadData} />
              ) : (
                <div className="flex-1 flex items-center justify-center text-cream-100/15">
                  <div className="text-center">
                    <AlertTriangle className="w-16 h-16 mx-auto mb-4 opacity-20" />
                    <p className="text-sm font-medium text-cream-100/25">Выберите спор</p>
                  </div>
                </div>
              )}
            </div>
          </>
        ) : (
          /* Complaints */
          <>
            <div
              className="w-[380px] border-r border-white/[0.04] flex flex-col overflow-hidden shrink-0"
              style={{ background: 'var(--low)' }}
            >
              {/* Search */}
              <div className="px-4 pt-4 pb-3 shrink-0">
                <div className="relative">
                  <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-cream-100/25" />
                  <input type="text" placeholder="Поиск жалоб..." value={searchQuery} onChange={(e) => setSearchQuery(e.target.value)}
                    className="w-full bg-white/[0.03] border border-white/[0.05] rounded-xl pl-9 pr-3 py-2.5 text-xs text-cream-100/80 placeholder-cream-100/20 focus:border-white/[0.1] focus:bg-white/[0.05] outline-none transition-all" />
                </div>
              </div>

              {/* Filter pills */}
              <div className="px-4 pb-3 flex gap-2 shrink-0">
                {([
                  ['all', 'Все', complaints.length + reviewComplaints.length],
                  ['pending', 'Ожидают', complaints.filter((c: LegacyAny) => c.status === 'pending').length],
                  ['resolved', 'Решено', complaints.filter((c: LegacyAny) => c.status !== 'pending').length],
                  ['reviews', 'На отзывы', reviewComplaints.length],
                ] as const).map(([key, label, count]) => (
                  <button key={key} onClick={() => { setComplaintTab(key); setSelectedComplaint(null); }}
                    className={cn(
                      'flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[11px] font-medium transition-all whitespace-nowrap',
                      complaintTab === key
                        ? key === 'pending' ? 'bg-yellow-500/15 text-yellow-400 border border-yellow-500/20'
                          : key === 'resolved' ? 'bg-green-500/15 text-green-400 border border-green-500/20'
                          : key === 'reviews' ? 'bg-purple-500/15 text-purple-400 border border-purple-500/20'
                          : 'bg-white/10 text-cream-50 border border-white/10'
                        : 'text-cream-100/30 hover:text-cream-100/50 hover:bg-white/[0.03] border border-transparent'
                    )}>
                    {label}
                    <span className="tabular-nums opacity-60">{count}</span>
                  </button>
                ))}
              </div>

              {/* Complaint list */}
              <div className="flex-1 overflow-y-auto">
                {(() => {
                  let items: LegacyAnyArray = [];
                  if (complaintTab === 'reviews') {
                    items = reviewComplaints.map((c: LegacyAny) => ({ ...c, _type: 'review' }));
                  } else {
                    items = complaints
                      .filter((c: LegacyAny) => {
                        if (complaintTab === 'pending') return c.status === 'pending';
                        if (complaintTab === 'resolved') return c.status !== 'pending';
                        return true;
                      })
                      .map((c: LegacyAny) => ({ ...c, _type: 'user' }));
                  }
                  if (searchQuery) {
                    const q = searchQuery.toLowerCase();
                    items = items.filter((c: LegacyAny) =>
                      String(c.id).includes(q) ||
                      (c.reason || '').toLowerCase().includes(q) ||
                      (c.reporter_name || '').toLowerCase().includes(q) ||
                      (c.target_name || '').toLowerCase().includes(q)
                    );
                  }
                  items.sort((a: LegacyAny, b: LegacyAny) => new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime());

                  if (items.length === 0) {
                    return (
                      <div className="flex flex-col items-center justify-center py-16 text-cream-100/20">
                        <AlertTriangle className="w-8 h-8 mb-2 opacity-40" />
                        <p className="text-xs">Нет жалоб</p>
                      </div>
                    );
                  }
                  return items.map((c: LegacyAny) => (
                    <div key={`${c._type}-${c.id}`} onClick={() => setSelectedComplaint(c)}
                      className={cn(
                        'flex items-start gap-3 px-4 py-3 cursor-pointer transition-all border-l-2 group',
                        selectedComplaint?.id === c.id && selectedComplaint?._type === c._type
                          ? 'bg-white/[0.06] border-l-gold-400' : 'border-l-transparent hover:bg-white/[0.03]'
                      )}>
                      <div className={cn(
                        'w-2 h-2 rounded-full mt-1.5 shrink-0',
                        c.status === 'pending' ? 'bg-yellow-400 animate-pulse' : 'bg-green-400'
                      )} />
                      <div className="flex-1 min-w-0">
                        <div className="flex items-baseline gap-2">
                          <span className="text-xs font-bold text-cream-50 font-mono">#{c.id}</span>
                          <span className={cn('text-[10px] px-1.5 py-0.5 rounded',
                            c._type === 'review' ? 'bg-purple-500/10 text-purple-400' : 'bg-blue-500/10 text-blue-400'
                          )}>
                            {c._type === 'review' ? 'Отзыв' : targetTypeLabel(c.target_type)}
                          </span>
                        </div>
                        <p className="text-xs text-cream-100/60 truncate mt-0.5">{c.reason || '—'}</p>
                        <div className="flex items-center gap-2 mt-0.5">
                          <span className="text-[11px] text-cream-100/30">{c.reporter_name || c.reporter_email || '—'}</span>
                          <span className="text-[11px] text-cream-100/20">→</span>
                          <span className="text-[11px] text-cream-100/30">{c.target_name || '—'}</span>
                        </div>
                      </div>
                      <span className={cn('text-[11px] px-2 py-0.5 rounded shrink-0',
                        c.status === 'pending' ? 'bg-yellow-500/10 text-yellow-400' : 'bg-green-500/10 text-green-400'
                      )}>
                        {c.status === 'pending' ? 'Ожидает' : 'Решено'}
                      </span>
                    </div>
                  ));
                })()}
              </div>
            </div>

            {/* Right: complaint detail */}
            <div className="flex-1 flex flex-col overflow-hidden">
              {selectedComplaint ? (
                <ComplaintDetail complaint={selectedComplaint} onClose={() => setSelectedComplaint(null)} onResolved={loadData} />
              ) : (
                <div className="flex-1 flex items-center justify-center text-cream-100/15">
                  <div className="text-center">
                    <AlertTriangle className="w-16 h-16 mx-auto mb-4 opacity-20" />
                    <p className="text-sm font-medium text-cream-100/25">Выберите жалобу</p>
                    <p className="text-xs text-cream-100/15 mt-1">из списка слева для рассмотрения</p>
                  </div>
                </div>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
