import { X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { AppSettings } from '../settings';

interface Props {
  settings: AppSettings;
  onSave: (settings: AppSettings) => Promise<void>;
  onClose: () => void;
}

export function SettingsModal({ settings, onSave, onClose }: Props) {
  const [targetRoot, setTargetRoot] = useState(settings.targetRoot);
  const [provider, setProvider] = useState(settings.ai?.provider ?? 'openai-compatible');
  const [endpoint, setEndpoint] = useState(settings.ai?.endpoint ?? 'https://api.openai.com/v1');
  const [model, setModel] = useState(settings.ai?.model ?? 'gpt-4.1-mini');
  const [apiKey, setApiKey] = useState(settings.ai?.api_key ?? '');
  const [reminderHours, setReminderHours] = useState(String(settings.reminderHours));
  const [locale, setLocale] = useState(settings.locale);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const modalRef = useRef<HTMLDivElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    closeButtonRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') requestClose();
      if (event.key !== 'Tab' || !modalRef.current) return;
      const focusable = Array.from(modalRef.current.querySelectorAll<HTMLElement>(
        'button:not([disabled]), input:not([disabled]), select:not([disabled])',
      ));
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (!first || !last) return;
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [dirty, onClose, saving]);

  const requestClose = () => {
    if (dirty && !saving && !window.confirm('设置尚未保存，确定关闭吗？')) return;
    onClose();
  };

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      await onSave({
        targetRoot,
        reminderHours: Number(reminderHours) > 0 ? Number(reminderHours) : 72,
        locale,
        ai: apiKey.trim()
          ? {
              provider,
              endpoint,
              model,
              api_key: apiKey,
            }
          : null,
      });
      onClose();
    } catch (saveError) {
      setError(`保存失败：${String(saveError)}`);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="modal-bg" role="presentation">
      <div className="modal" ref={modalRef} role="dialog" aria-modal="true" aria-labelledby="settings-title">
        <div className="modal-head">
          <strong id="settings-title">BlueTidy 设置</strong>
          <button ref={closeButtonRef} type="button" className="icon-action" onClick={requestClose} aria-label="关闭设置" title="关闭">
            <X size={16} />
          </button>
        </div>
        <label className="field">
          <span>默认迁移目标</span>
          <input name="targetRoot" autoComplete="off" value={targetRoot} onChange={(event) => { setTargetRoot(event.target.value); setDirty(true); }} placeholder="D:\\BlueTidy-Moved…" />
        </label>
        <div className="field-grid">
          <label className="field">
            <span>扫描提醒间隔（小时）</span>
            <input name="reminderHours" autoComplete="off" value={reminderHours} type="number" min="1" inputMode="numeric" onChange={(event) => { setReminderHours(event.target.value); setDirty(true); }} />
          </label>
          <label className="field">
            <span>语言</span>
            <select name="locale" value={locale} onChange={(event) => { setLocale(event.target.value as 'zh-CN' | 'en-US'); setDirty(true); }}>
              <option value="zh-CN">简体中文</option>
            </select>
          </label>
        </div>
        <div className="field-grid">
          <label className="field">
            <span>TidyPilot Provider</span>
            <input name="provider" autoComplete="off" spellCheck={false} value={provider} onChange={(event) => { setProvider(event.target.value); setDirty(true); }} />
          </label>
          <label className="field">
            <span>Model</span>
            <input name="model" autoComplete="off" spellCheck={false} value={model} onChange={(event) => { setModel(event.target.value); setDirty(true); }} />
          </label>
        </div>
        <label className="field">
          <span>Endpoint</span>
          <input name="endpoint" autoComplete="url" spellCheck={false} type="url" value={endpoint} onChange={(event) => { setEndpoint(event.target.value); setDirty(true); }} />
        </label>
        <label className="field">
          <span>API Key</span>
          <input name="apiKey" autoComplete="off" spellCheck={false} value={apiKey} type="password" onChange={(event) => { setApiKey(event.target.value); setDirty(true); }} />
        </label>
        {error && <div className="error-line" role="alert">{error}</div>}
        <div className="modal-actions">
          <button type="button" className="ghost" onClick={requestClose} disabled={saving}>取消</button>
          <button type="button" className="primary" onClick={save} disabled={saving}>{saving ? '保存中…' : '保存'}</button>
        </div>
      </div>
    </div>
  );
}
