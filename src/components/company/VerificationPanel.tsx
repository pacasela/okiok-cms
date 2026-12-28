import { useCallback, useEffect, useState } from 'react';
import { FileText, Upload, X, Check, Clock, AlertCircle, RefreshCw, ExternalLink } from 'lucide-react';
import { toast } from '@/components/Toast';
import {
  fetchCompanyVerification,
  submitCompanyVerification,
  uploadPrivateFile,
} from '@/lib/api';
import type { Company, CompanyVerificationInfo, CompanyVerificationStatus } from '@/lib/types';
import { getErrorMessage, formatDateTime, cn } from '@/lib/utils';
import { safeAttachmentUrl } from '@/lib/url';

const EMPTY_FORM = {
  inn: '',
  ogrn: '',
  kpp: '',
  legal_address: '',
  website: '',
  contact_person: '',
};

function statusView(status: CompanyVerificationStatus) {
  switch (status) {
    case 'approved':
      return { label: 'Одобрена', tone: 'ok' as const, text: 'Проверено администрацией OkiOk. Реквизиты подтверждены, покупатели видят значок проверенной компании.' };
    case 'pending':
      return { label: 'На проверке', tone: 'warn' as const, text: 'Заявка отправлена. Администрация проверяет реквизиты и документы — обычно это занимает до нескольких рабочих дней.' };
    case 'rejected':
      return { label: 'Отклонена', tone: 'bad' as const, text: 'Заявка отклонена. Исправьте данные и отправьте её повторно.' };
    default:
      return { label: 'Не отправлена', tone: 'idle' as const, text: 'Подтвердите реквизиты компании, чтобы получить значок «Проверено администрацией OkiOk».' };
  }
}

/**
 * Блок «Верификация компании» в личном кабинете: статус, форма заявки,
 * загрузка документов и повторная отправка после отклонения.
 */
export function VerificationPanel({ company, onChanged }: {
  company: Company;
  onChanged?: () => void | Promise<void>;
}) {
  const [info, setInfo] = useState<CompanyVerificationInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [form, setForm] = useState(EMPTY_FORM);
  const [documents, setDocuments] = useState<string[]>([]);

  const load = useCallback(async () => {
    let cancelled = false;
    setLoading(true);
    setFailed(false);
    try {
      // Чтение не падает, если роут ещё не задеплоен: ver null считаем
      // «нет данных» и берём статус из карточки компании.
      const data = await fetchCompanyVerification(company.id);
      if (cancelled) return;
      setInfo(data);
      const request = data?.request;
      if (request) {
        setForm({
          inn: request.inn ?? '',
          ogrn: request.ogrn ?? '',
          kpp: request.kpp ?? '',
          legal_address: request.legal_address ?? '',
          website: request.website ?? '',
          contact_person: request.contact_person ?? '',
        });
        setDocuments(request.documents ?? []);
      }
    } catch {
      if (!cancelled) setFailed(true);
    } finally {
      if (!cancelled) setLoading(false);
    }
    return () => { cancelled = true; };
  }, [company.id]);

  useEffect(() => { void load(); }, [load]);

  const status = info?.status ?? company.verification_status ?? 'none';
  const request = info?.request ?? null;
  const view = statusView(status);
  const rejected = status === 'rejected';
  const reason = request?.reason ?? request?.rejection_reason ?? '';
  const canEdit = status === 'none' || rejected;
  const verifiedAt = company.verified_at ?? request?.reviewed_at ?? request?.updated_at ?? '';

  async function uploadDocuments(e: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files ?? []);
    e.target.value = '';
    if (!files.length) return;
    setUploading(true);
    try {
      const urls = await Promise.all(files.map((file) => uploadPrivateFile(file)));
      setDocuments((prev) => [...prev, ...urls]);
      toast.success(`Загружено документов: ${urls.length}`);
    } catch (err) {
      toast.error(getErrorMessage(err, 'Не удалось загрузить документы'));
    } finally {
      setUploading(false);
    }
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!form.inn.trim() || !form.ogrn.trim() || !form.legal_address.trim() || !form.contact_person.trim()) {
      toast.error('Заполните ИНН, ОГРН, юридический адрес и контактное лицо');
      return;
    }
    setSubmitting(true);
    try {
      const data = await submitCompanyVerification(company.id, {
        inn: form.inn.trim(),
        ogrn: form.ogrn.trim(),
        kpp: form.kpp.trim(),
        legal_address: form.legal_address.trim(),
        website: form.website.trim(),
        contact_person: form.contact_person.trim(),
        documents,
      });
      setInfo(data);
      toast.success(rejected ? 'Заявка отправлена повторно' : 'Заявка на верификацию отправлена');
      await onChanged?.();
    } catch (err) {
      toast.error(getErrorMessage(err, 'Не удалось отправить заявку'));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <section className="ok-form-card ok-verify-card">
      <div className="ok-shop-admin-head">
        <div>
          <p className="ok-eyebrow">Доверие покупателей</p>
          <h2>Верификация компании</h2>
          <p className="ok-muted" style={{ fontSize: 13, maxWidth: 640 }}>
            Подтвердите реквизиты и приложите документы. После одобрения администрацией
            возле названия магазина появится значок проверенной компании.
          </p>
        </div>
      </div>

      {loading ? (
        <div className="ok-verify-skeleton skeleton" style={{ height: 76 }} />
      ) : failed ? (
        <div className="ok-verify-error">
          <AlertCircle size={18} />
          <span>Не удалось загрузить статус верификации.</span>
          <button type="button" className="btn btn-tonal" onClick={() => void load()}>
            <RefreshCw size={14} /> Повторить
          </button>
        </div>
      ) : (
        <>
          <div className={cn('ok-verify-status', `ok-verify-status--${view.tone}`)}>
            <span className="ok-verify-status-icon">
              {status === 'approved' ? <Check size={17} /> : status === 'pending' ? <Clock size={17} /> : status === 'rejected' ? <AlertCircle size={17} /> : <FileText size={17} />}
            </span>
            <div className="ok-verify-status-text">
              <strong>{view.label}</strong>
              <span>{view.text}</span>
              {rejected && reason && (
                <p className="ok-verify-reason"><b>Причина:</b> {reason}</p>
              )}
              {status === 'approved' && verifiedAt && (
                <span className="ok-verify-date">Дата проверки: {formatDateTime(verifiedAt)}</span>
              )}
              {status === 'pending' && request?.created_at && (
                <span className="ok-verify-date">Отправлена: {formatDateTime(request.created_at)}</span>
              )}
            </div>
          </div>

          {canEdit && (
            <form className="ok-verify-form" onSubmit={submit}>
              <div className="ok-form-row">
                <label className="ok-field">
                  <span>ИНН <span style={{ color: 'var(--error)' }}>*</span></span>
                  <input value={form.inn} onChange={(e) => setForm({ ...form, inn: e.target.value })}
                    inputMode="numeric" placeholder="10 или 12 цифр" />
                </label>
                <label className="ok-field">
                  <span>ОГРН <span style={{ color: 'var(--error)' }}>*</span></span>
                  <input value={form.ogrn} onChange={(e) => setForm({ ...form, ogrn: e.target.value })}
                    inputMode="numeric" placeholder="ОГРН / ОГРНИП" />
                </label>
                <label className="ok-field">
                  КПП
                  <input value={form.kpp} onChange={(e) => setForm({ ...form, kpp: e.target.value })}
                    placeholder="Для юридических лиц" />
                </label>
                <label className="ok-field">
                  Сайт
                  <input value={form.website} onChange={(e) => setForm({ ...form, website: e.target.value })}
                    placeholder="https://example.com" />
                </label>
                <label className="ok-field full" style={{ gridColumn: '1 / -1' }}>
                  <span>Юридический адрес <span style={{ color: 'var(--error)' }}>*</span></span>
                  <input value={form.legal_address} onChange={(e) => setForm({ ...form, legal_address: e.target.value })}
                    placeholder="Страна, город, улица, дом" />
                </label>
                <label className="ok-field full" style={{ gridColumn: '1 / -1' }}>
                  <span>Контактное лицо <span style={{ color: 'var(--error)' }}>*</span></span>
                  <input value={form.contact_person} onChange={(e) => setForm({ ...form, contact_person: e.target.value })}
                    placeholder="ФИО ответственного сотрудника" />
                </label>
              </div>

              <div className="ok-verify-docs">
                <div className="ok-verify-docs-head">
                  <div>
                    <strong>Документы</strong>
                    <p className="ok-muted" style={{ fontSize: 12, marginTop: 3 }}>
                      Скан свидетельства, выписки или иного подтверждения. PDF или изображения.
                    </p>
                  </div>
                  <label className="btn btn-tonal">
                    <Upload size={14} /> {uploading ? 'Загружаем…' : 'Загрузить'}
                    <input type="file" accept=".pdf,image/*" multiple hidden onChange={(e) => void uploadDocuments(e)} />
                  </label>
                </div>
                {documents.length > 0 && (
                  <ul className="ok-verify-doc-list">
                    {documents.map((url, index) => {
                      const href = safeAttachmentUrl(url);
                      return (
                        <li key={`${url}-${index}`}>
                          <FileText size={14} />
                          {href ? (
                            <a href={href} target="_blank" rel="noreferrer">Документ {index + 1} <ExternalLink size={11} /></a>
                          ) : <span>Документ {index + 1}</span>}
                          <button type="button" className="ok-icon-action" aria-label="Удалить документ"
                            onClick={() => setDocuments((prev) => prev.filter((_, i) => i !== index))}>
                            <X size={13} />
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>

              <div className="ok-form-actions">
                <button type="submit" className="btn btn-primary" disabled={submitting || uploading}>
                  {submitting ? 'Отправляем…' : rejected ? 'Отправить повторно' : 'Отправить на проверку'}
                </button>
              </div>
            </form>
          )}
        </>
      )}
    </section>
  );
}
