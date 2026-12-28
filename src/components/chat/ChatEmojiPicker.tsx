import { useState } from 'react';
import { X } from 'lucide-react';

/**
 * Компактный эмодзи-пикер для поля ввода чата (без внешних зависимостей).
 * Вставляет выбранный символ в текст сообщения, а не отправляет его сразу.
 */
const GROUPS: { key: string; icon: string; emojis: string[] }[] = [
  {
    key: 'smile',
    icon: '😀',
    emojis: [
      '😀', '😃', '😄', '😁', '😆', '😅', '😂', '🤣', '🙂', '🙃', '😉', '😊', '😇', '🥰', '😍', '🤩',
      '😘', '😋', '😜', '🤪', '🤗', '🤔', '😐', '😑', '😴', '😮', '😢', '😭', '😡', '🥳', '😎', '🤓',
      '🤖', '💩', '👻', '💀',
    ],
  },
  {
    key: 'gesture',
    icon: '👍',
    emojis: [
      '👍', '👎', '👌', '✌️', '🤞', '🤙', '👋', '✋', '👏', '🙌', '🤝', '🙏', '💪', '👀', '🤳', '🫶',
    ],
  },
  {
    key: 'heart',
    icon: '❤️',
    emojis: [
      '❤️', '🧡', '💛', '💚', '💙', '💜', '🖤', '🤍', '💔', '💕', '💖', '💘', '💯', '🔥', '✨', '⭐',
      '🎉', '🎁', '🏆', '✅', '❌', '⚠️', '❓', '❗',
    ],
  },
  {
    key: 'things',
    icon: '🛍️',
    emojis: [
      '🛍️', '🛒', '💳', '💵', '💰', '📦', '🚚', '🏪', '🏠', '🔑', '🔧', '💡', '📱', '💻', '🎧', '📷',
      '👕', '👟', '👜', '💄', '💍', '🧸', '🌸', '🌹', '☕', '🍕', '🎂', '🚗',
    ],
  },
];

export function ChatEmojiPicker({ onPick, onClose }: { onPick: (emoji: string) => void; onClose: () => void }) {
  const [group, setGroup] = useState(0);
  return (
    <div className="ok-emoji-pop" role="dialog" aria-label="Выбор эмодзи">
      <div className="ok-emoji-pop-head">
        {GROUPS.map((g, i) => (
          <button
            key={g.key}
            type="button"
            onClick={() => setGroup(i)}
            aria-label={`Категория эмодзи ${i + 1}`}
            aria-pressed={group === i}
            className={group === i ? 'is-active' : undefined}
          >
            {g.icon}
          </button>
        ))}
        <span style={{ flex: 1 }} />
        <button type="button" onClick={onClose} aria-label="Закрыть выбор эмодзи">
          <X size={14} />
        </button>
      </div>
      <div className="ok-emoji-pop-grid">
        {GROUPS[group].emojis.map((emoji, i) => (
          <button key={`${emoji}-${i}`} type="button" onClick={() => onPick(emoji)}>
            {emoji}
          </button>
        ))}
      </div>
    </div>
  );
}
