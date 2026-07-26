import clsx from 'clsx';
import {
  ArrowRight,
  Bot,
  BrushCleaning,
  CheckCircle2,
  ClipboardCheck,
  FolderTree,
  HardDrive,
  ListChecks,
  MessageSquare,
  Route,
  Send,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Undo2,
  type LucideIcon,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { api } from '../api';
import { formatBytes, riskLabel, sourceLabel, supportLabel } from '../format';
import type { AdvisorPromptId, AdvisorReply, AiSettings, AssetDetail, SoftwareAsset } from '../types';

interface Props {
  asset: SoftwareAsset | null;
  detail: AssetDetail | null;
  ai: AiSettings | null;
  variant?: 'detail' | 'chat';
  onOpenCleanup?: () => void;
  onOpenMigration?: () => void;
}

const advisorPrompts: Array<{
  id: AdvisorPromptId;
  label: string;
  description: string;
  question: string;
  icon: LucideIcon;
}> = [
  {
    id: 'c_drive_migration',
    label: 'C 盘迁移',
    description: '是否值得搬',
    question: '是否迁出 C 盘？',
    icon: HardDrive,
  },
  {
    id: 'cleanup_slimming',
    label: '瘦身清理',
    description: '查缓存日志',
    question: '能先瘦身吗？',
    icon: BrushCleaning,
  },
  {
    id: 'risk_review',
    label: '风险复核',
    description: '看阻断项',
    question: '风险在哪？',
    icon: ShieldCheck,
  },
  {
    id: 'rollback_explain',
    label: '回滚说明',
    description: '看恢复方式',
    question: '怎么回滚？',
    icon: Undo2,
  },
];

export function AdvisorPanel({ asset, detail, ai, variant = 'detail', onOpenCleanup, onOpenMigration }: Props) {
  const [question, setQuestion] = useState('');
  const [reply, setReply] = useState<AdvisorReply | null>(null);
  const [activePrompt, setActivePrompt] = useState<AdvisorPromptId>('quick_assess');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    setReply(null);
    setQuestion('');
    setActivePrompt('quick_assess');
    setErr(null);
  }, [asset?.id]);

  const ask = async (nextQuestion = question, promptId: AdvisorPromptId = activePrompt) => {
    if (!asset || busy) return;
    setBusy(true);
    setQuestion(nextQuestion);
    setActivePrompt(promptId);
    setErr(null);
    try {
      const next = await api.advisorChat({ asset, detail, question: nextQuestion, prompt_id: promptId, ai });
      setReply(next);
    } catch (error) {
      setErr(String(error));
    } finally {
      setBusy(false);
    }
  };

  if (!asset) {
    return (
      <section className={clsx('advisor', variant === 'chat' && 'advisor-compact', 'empty-state')}>
        <Bot size={34} />
        <h2>{variant === 'chat' ? '助手' : '资产详情'}</h2>
        <p>扫描后选择一个软件资产。</p>
      </section>
    );
  }

  if (variant === 'chat') {
    const modeLabel = ai ? 'AI 增强已配置' : '本地规则模式';
    return (
      <section className="advisor advisor-compact">
        <div className="advisor-chat side-chat">
          <div className="pilot-card">
            <div className="pilot-title">
              <span><Sparkles size={15} /> TidyPilot</span>
              <small>{modeLabel}</small>
            </div>
            <p>只看元数据和规则结果。</p>
          </div>

          <div className="side-chat-context">
            <span className="eyebrow">CURRENT ASSET</span>
            <strong>{asset.name}</strong>
            <small>{asset.migration.support === 'safe' ? '可迁移' : '需确认'} · {asset.install_location ?? '无目录'}</small>
          </div>

          <div className="prompt-grid" aria-label="TidyPilot 内置提示词">
            {advisorPrompts.map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.id}
                  type="button"
                  className={activePrompt === item.id ? 'active' : ''}
                  onClick={() => ask(item.question, item.id)}
                  disabled={busy}
                >
                  <Icon size={14} />
                  <span>
                    <strong>{item.label}</strong>
                    <small>{item.description}</small>
                  </span>
                </button>
              );
            })}
          </div>

          {reply && (
            <div className={clsx('reply-box', `risk-${reply.risk}`)}>
              <strong>{reply.title}</strong>
              <span className="reply-mode">{reply.mode.startsWith('ai:') ? 'AI 增强' : '本地规则'}</span>
              <p>{reply.summary}</p>
              {reply.bullets.length > 0 && (
                <ul className="plain-list">
                  {reply.bullets.map((item) => <li key={item}>{item}</li>)}
                </ul>
              )}
              <div className="suggestion">{reply.suggested_action}</div>
            </div>
          )}
          {!reply && (
            <div className="side-empty">
              <ListChecks size={15} />
              <span>选一个问题，或直接输入。</span>
            </div>
          )}
          {err && <div className="error-line" role="status" aria-live="polite">{err}</div>}
          <div className="ask-row side-ask-row">
            <input
              name="advisorQuestion"
              aria-label="向 TidyPilot 提问"
              autoComplete="off"
              value={question}
              onChange={(event) => setQuestion(event.target.value)}
              onKeyDown={(event) => { if (event.key === 'Enter') ask(question, activePrompt); }}
              placeholder={ai ? '继续问…' : '问本地规则…'}
            />
            <button type="button" className="primary icon-text" onClick={() => ask(question, activePrompt)} disabled={busy}>
              <Send size={14} /> {busy ? '分析' : '发送'}
            </button>
          </div>
        </div>
      </section>
    );
  }

  const decision = decisionCopy(asset);
  const canMigrate = asset.migration.support !== 'blocked' && Boolean(asset.install_location);
  const canCleanup = Boolean(asset.install_location);

  return (
    <section className="asset-workbench">
      <div className={clsx('decision-board', `decision-${asset.migration.support}`)}>
        <div className="decision-copy">
          <div className="eyebrow">LOCAL DECISION</div>
          <h2>{decision.title}</h2>
          <p>{asset.migration.reason}</p>
        </div>
        <div className="decision-score">
          <span className={clsx('support-badge', `support-${asset.migration.support}`)}>
            {supportLabel(asset.migration.support)}
          </span>
          <strong>{asset.confidence.value}%</strong>
          <small>可信度</small>
        </div>
      </div>

      <div className="asset-command-row">
        <button
          type="button"
          className="primary icon-text"
          disabled={!canMigrate || !onOpenMigration}
          onClick={onOpenMigration}
        >
          <Route size={15} /> 迁移计划 <ArrowRight size={14} />
        </button>
        <button
          type="button"
          className="ghost icon-text"
          disabled={!canCleanup || !onOpenCleanup}
          onClick={onOpenCleanup}
        >
          <BrushCleaning size={15} /> 瘦身分析
        </button>
        <div className="ai-hint">
          <MessageSquare size={14} />
          <span>右侧可追问</span>
        </div>
      </div>

      <div className="detail-grid decision-metrics">
        <Metric label="体积" value={formatBytes(asset.size_bytes)} />
        <Metric label="风险" value={riskLabel(asset.risk)} />
        <Metric label="类型" value={asset.install_kind.toUpperCase()} />
        <Metric label="来源" value={asset.sources.map(sourceLabel).join(' / ')} />
      </div>

      <div className="workbench-grid">
        <div className="detail-section next-step-card">
          <div className="section-title"><ClipboardCheck size={14} /> 治理就绪度</div>
          <div className="readiness-list">
            <ReadinessItem ok={Boolean(asset.install_location)} label="安装目录" value={asset.install_location ?? '未发现'} />
            <ReadinessItem ok={canMigrate} label="迁移入口" value={supportLabel(asset.migration.support)} />
            <ReadinessItem ok={asset.migration.blockers.length === 0} label="阻断项" value={`${asset.migration.blockers.length} 项`} />
          </div>
          {asset.migration.blockers.length > 0 && (
            <ul className="plain-list">
              {asset.migration.blockers.map((item) => <li key={item}>{item}</li>)}
            </ul>
          )}
        </div>

        <div className="detail-section evidence-card">
          <div className="section-title"><FolderTree size={14} /> 关键证据</div>
          <div className="kv">
            <span>发布者</span>
            <code>{asset.publisher ?? '未知'}</code>
          </div>
          <div className="kv">
            <span>版本</span>
            <code>{asset.version ?? '未知'}</code>
          </div>
          <div className="kv">
            <span>卸载命令</span>
            <code>{asset.uninstall_string ?? '未发现'}</code>
          </div>
        </div>
      </div>

      <details className="detail-section evidence-drawer">
        <summary><ShieldAlert size={14} /> 完整路径证据</summary>
        <div className="kv">
          <span>安装目录</span>
          <code>{asset.install_location ?? '未发现'}</code>
        </div>
        <div className="kv">
          <span>图标来源</span>
          <code>{asset.display_icon ?? '未发现'}</code>
        </div>
        {detail?.registry_evidence.map((item) => (
          <div className="kv" key={item}>
            <span>注册表</span>
            <code>{item}</code>
          </div>
        ))}
        {detail?.notes.map((item) => (
          <div className="kv" key={item}>
            <span>规则备注</span>
            <code>{item}</code>
          </div>
        ))}
      </details>
    </section>
  );
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div className="metric">
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  );
}

function ReadinessItem({ ok, label, value }: { ok: boolean; label: string; value: string }) {
  return (
    <div className={clsx('readiness-item', ok ? 'is-ok' : 'is-warn')}>
      <CheckCircle2 size={14} />
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  );
}

function decisionCopy(asset: SoftwareAsset): { title: string } {
  if (asset.migration.support === 'safe') return { title: '可治理' };
  if (asset.migration.support === 'caution') return { title: '先核风险' };
  if (asset.migration.support === 'blocked') return { title: '暂不迁移' };
  return { title: '信息不足' };
}
