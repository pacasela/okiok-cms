import { motion } from 'framer-motion';

/**
 * Единый полноэкранный лоадер в стиле OkiOk.
 * Отображается ДО полной загрузки приложения и исчезает только после того,
 * как весь контент готов. Промежуточные заглушки (скелетоны) не показываются —
 * только этот лоадер, затем сразу готовый контент.
 */
export default function FullScreenLoader() {
  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.25, ease: 'easeOut' }}
      className="pointer-events-none fixed inset-0 z-[100] flex items-center justify-center bg-[rgba(13,11,22,0.9)] p-6 backdrop-blur-[2px]"
      role="status"
      aria-live="polite"
      aria-label="Загрузка"
    >
      <div className="flex w-full max-w-[240px] flex-col items-center gap-4 rounded-2xl border border-white/10 bg-[#151226]/90 px-8 py-10 shadow-2xl shadow-black/50">
        {/* Пульсирующее кольцо */}
        <div className="relative flex h-16 w-16 items-center justify-center">
          <motion.span
            className="absolute inset-0 rounded-full bg-gradient-to-tr from-blue-600 via-emerald-400 to-pink-500 opacity-40"
            animate={{ scale: [1, 1.35, 1], opacity: [0.4, 0.15, 0.4] }}
            transition={{ duration: 1.6, repeat: Infinity, ease: 'easeInOut' }}
          />
          {/* Вращающееся кольцо-ободок */}
          <motion.span
            className="absolute inset-0 rounded-full border-2 border-transparent"
            style={{
              borderTopColor: '#4f46e5',
              borderRightColor: '#34d399',
              borderBottomColor: '#ec4899',
            }}
            animate={{ rotate: 360 }}
            transition={{ duration: 1.4, repeat: Infinity, ease: 'linear' }}
          />
          {/* Центр с галочкой */}
          <motion.div
            className="flex h-10 w-10 items-center justify-center rounded-full bg-gradient-to-tr from-blue-600 via-emerald-400 to-pink-500 shadow-lg shadow-blue-600/40"
            animate={{ scale: [1, 1.08, 1] }}
            transition={{ duration: 1.6, repeat: Infinity, ease: 'easeInOut' }}
          >
            <motion.svg
              viewBox="0 0 24 24"
              className="h-6 w-6 text-white"
              fill="none"
              stroke="currentColor"
              strokeWidth="3.5"
              strokeLinecap="round"
              strokeLinejoin="round"
              initial={{ pathLength: 0, opacity: 0 }}
              animate={{ pathLength: 1, opacity: 1 }}
              transition={{ duration: 0.8, ease: 'easeOut' }}
            >
              <motion.path d="M5 13l4 4L19 7" />
            </motion.svg>
          </motion.div>
        </div>

        {/* Текст с анимированными точками */}
        <div className="font-[Inter,system-ui,sans-serif] text-sm font-medium text-cream-100/80">
          Загрузка
          <motion.span
            className="inline-flex w-5 justify-start"
            animate={{ opacity: [0.2, 1, 0.2] }}
            transition={{ duration: 1.2, repeat: Infinity, ease: 'easeInOut' }}
          >
            ...
          </motion.span>
        </div>
      </div>
    </motion.div>
  );
}