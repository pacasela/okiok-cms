import { useEffect, useRef, useState } from 'react';
import { FileText, Mic, Pause, Play, Send } from 'lucide-react';
import { toast } from '@/components/Toast';
import { safeAttachmentUrl } from '@/lib/url';
import type { Attachment } from '@/lib/types';

/** Голосовое считаем файлом-аудио, а не документом. */
function isVoice(a: Attachment): boolean {
  return a.mime_type?.startsWith('audio/') ?? false;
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

/** Вложение: картинка, документ или голосовое с проигрывателем. */
export function AttachmentView({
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

  if (att.mime_type?.startsWith('image/')) {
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
export function VoiceRecorder({ onSend }: { onSend: (blob: Blob, seconds: number) => void }) {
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
