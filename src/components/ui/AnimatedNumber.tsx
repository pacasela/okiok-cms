import { useEffect, useRef } from 'react';
import { animate, motion, useMotionValue, useReducedMotion, useTransform } from 'framer-motion';

interface AnimatedNumberProps {
  value: number;
  /** Количество знаков после запятой (например 1 для рейтинга). */
  decimals?: number;
  className?: string;
  /** Длительность анимации, сек. */
  duration?: number;
}

/**
 * Плавная анимация числового значения (count-up) с учётом reduced-motion.
 * Для дробных значений использует toFixed(decimals).
 */
export function AnimatedNumber({ value, decimals = 0, className, duration = 0.7 }: AnimatedNumberProps) {
  const reduceMotion = useReducedMotion();
  const motionValue = useMotionValue(reduceMotion ? value : 0);
  const rounded = useTransform(motionValue, (latest) => {
    const n = Number.isFinite(latest) ? latest : 0;
    return decimals > 0 ? n.toFixed(decimals) : String(Math.round(n));
  });
  const prev = useRef(reduceMotion ? value : 0);

  useEffect(() => {
    if (reduceMotion) {
      motionValue.set(value);
      prev.current = value;
      return;
    }
    const from = prev.current;
    prev.current = value;
    motionValue.set(from);
    const controls = animate(motionValue, value, {
      duration,
      ease: 'easeOut',
    });
    return () => controls.stop();
  }, [value, reduceMotion, motionValue, duration]);

  return <motion.span className={className}>{rounded}</motion.span>;
}
