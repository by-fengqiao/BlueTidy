import { X } from 'lucide-react';
import { useState } from 'react';
import type { AppSettings } from '../settings';

interface Props {
  settings: AppSettings;
  onSave: (settings: AppSettings) => void;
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

  const save = () => {
    onSave({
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
  };

  return (
    <div className="modal-bg" role="presentation">
      <div className="modal" role="dialog" aria-modal="true" aria-label="BlueTidy 设置">
        <div className="modal-head">
          <strong>BlueTidy 设置</strong>
          <button type="button" className="icon-action" onClick={onClose} title="关闭">
            <X size={16} />
          </button>
        </div>
        <label className="field">
          <span>默认迁移目标</span>
          <input value={targetRoot} onChange={(event) => setTargetRoot(event.target.value)} placeholder="D:\\BlueTidy-Moved" />
        </label>
        <div className="field-grid">
          <label className="field">
            <span>扫描提醒间隔（小时）</span>
            <input value={reminderHours} type="number" min="1" onChange={(event) => setReminderHours(event.target.value)} />
          </label>
          <label className="field">
            <span>语言</span>
            <select value={locale} onChange={(event) => setLocale(event.target.value as 'zh-CN' | 'en-US')}>
              <option value="zh-CN">简体中文</option>
              <option value="en-US">English</option>
            </select>
          </label>
        </div>
        <div className="field-grid">
          <label className="field">
            <span>TidyPilot Provider</span>
            <input value={provider} onChange={(event) => setProvider(event.target.value)} />
          </label>
          <label className="field">
            <span>Model</span>
            <input value={model} onChange={(event) => setModel(event.target.value)} />
          </label>
        </div>
        <label className="field">
          <span>Endpoint</span>
          <input value={endpoint} onChange={(event) => setEndpoint(event.target.value)} />
        </label>
        <label className="field">
          <span>API Key</span>
          <input value={apiKey} type="password" onChange={(event) => setApiKey(event.target.value)} />
        </label>
        <div className="modal-actions">
          <button type="button" className="ghost" onClick={onClose}>取消</button>
          <button type="button" className="primary" onClick={save}>保存</button>
        </div>
      </div>
    </div>
  );
}
