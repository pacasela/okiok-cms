
import { getErrorMessage } from '@/lib/utils';
import { useState, useRef, type ChangeEvent } from 'react';
import { Upload, X, ImageIcon, ArrowLeft, ArrowRight } from 'lucide-react';
import { apiRequest, getApiUrl } from '@/lib/http';
import { getToken } from '@/lib/api';
import { toast } from '@/components/Toast';

interface ImageUploadProps {
  images: string[];
  onChange: (images: string[]) => void;
  maxImages?: number;
}

/**
 * Загрузка фотографий объявления в оформлении шаблона: сетка плиток,
 * отметка «Главное», перестановка и удаление. Логика загрузки прежняя.
 */
export function ImageUpload({ images, onChange, maxImages = 10 }: ImageUploadProps) {
  const [uploading, setUploading] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  async function handleFiles(e: ChangeEvent<HTMLInputElement>) {
    const files = e.target.files;
    if (!files || files.length === 0) return;

    const remaining = maxImages - images.length;
    if (remaining <= 0) return;

    setUploading(true);
    try {
      const newImages: string[] = [];

      for (const file of Array.from(files).slice(0, remaining)) {
        if (!file.type.startsWith('image/')) continue;
        if (file.size > 5 * 1024 * 1024) {
          toast.error(`Файл "${file.name}" слишком большой (макс 5МБ)`);
          continue;
        }

        try {
          const formData = new FormData();
          formData.append('file', file);
          // Фото объявлений сервер помечает водяным знаком okiok.ru.
          formData.append('purpose', 'listing');
          const data = await apiRequest<{ url: string }>('POST', '/upload', {
            body: formData,
            token: getToken() ?? undefined,
          });
          newImages.push(toAbsoluteUrl(data.url));
        } catch (err) {
          toast.error(getErrorMessage(err, 'Ошибка загрузки'));
        }
      }

      onChange([...images, ...newImages]);
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  }

  function removeImage(idx: number) {
    onChange(images.filter((_, i) => i !== idx));
  }

  function moveImage(idx: number, dir: -1 | 1) {
    const newIdx = idx + dir;
    if (newIdx < 0 || newIdx >= images.length) return;
    const next = [...images];
    [next[idx], next[newIdx]] = [next[newIdx], next[idx]];
    onChange(next);
  }

  return (
    <div>
      <div className="ok-upload-grid">
        {images.map((img, i) => (
          <div key={i} className="ok-upload-tile">
            <img src={img} alt="" />
            {i === 0 && <span className="ok-upload-badge">Главное</span>}
            <button
              type="button"
              onClick={() => removeImage(i)}
              className="ok-upload-remove"
              aria-label="Удалить фото"
            >
              <X size={14} />
            </button>
            <div className="ok-upload-actions">
              <button
                type="button"
                onClick={() => moveImage(i, -1)}
                disabled={i === 0}
                aria-label="Переместить назад"
              >
                <ArrowLeft size={13} />
              </button>
              <button
                type="button"
                onClick={() => moveImage(i, 1)}
                disabled={i === images.length - 1}
                aria-label="Переместить вперёд"
              >
                <ArrowRight size={13} />
              </button>
            </div>
          </div>
        ))}

        {images.length < maxImages && (
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            disabled={uploading}
            className="ok-upload-add"
          >
            {uploading ? (
              <span className="ok-spinner" />
            ) : (
              <>
                <Upload size={20} />
                <span>Добавить</span>
              </>
            )}
          </button>
        )}
      </div>

      <input
        ref={fileRef}
        type="file"
        accept="image/*"
        multiple
        style={{ display: 'none' }}
        onChange={handleFiles}
      />

      {images.length === 0 && (
        <p className="ok-muted" style={{ marginTop: 10, display: 'flex', alignItems: 'center', gap: 6, fontSize: 12 }}>
          <ImageIcon size={14} /> Загрузите до {maxImages} фотографий (JPG, PNG, до 5 МБ)
        </p>
      )}
    </div>
  );
}

/** Convert a server-relative /uploads/... URL into an absolute one the browser can load. */
function toAbsoluteUrl(url: string): string {
  if (/^https?:\/\//.test(url)) return url;
  const base = getApiUrl().replace(/\/api$/, '');
  return `${base}${url.startsWith('/') ? url : `/${url}`}`;
}
