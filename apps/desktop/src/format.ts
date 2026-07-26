export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  const digits = value >= 100 || unit === 0 ? 0 : value >= 10 ? 1 : 2;
  return `${value.toFixed(digits)} ${units[unit]}`;
}

export function formatTime(value: string | null | undefined): string {
  if (!value) return '-';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '-';
  const locale = typeof document === 'undefined' ? 'zh-CN' : document.documentElement.lang || 'zh-CN';
  return new Intl.DateTimeFormat(locale, {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

export function supportLabel(value: string): string {
  return {
    safe: '可迁移',
    caution: '需谨慎',
    blocked: '已阻止',
    unknown: '未知',
  }[value] ?? value;
}

export function riskLabel(value: string): string {
  return {
    low: '低',
    medium: '中',
    high: '高',
    blocked: '阻止',
  }[value] ?? value;
}

export function sourceLabel(value: string): string {
  return {
    registry_uninstall: '注册表',
    start_menu_shortcut: '开始菜单',
    winget: 'Winget',
    scoop: 'Scoop',
    steam: 'Steam',
    epic: 'Epic',
    xbox: 'Xbox',
    microsoft_store: 'Store',
    heuristic: '启发式',
  }[value] ?? value;
}

export function cleanupKindLabel(value: string): string {
  return {
    cache: '缓存',
    log: '日志',
    temp: '临时',
    document: '文档',
    example: '示例',
    offline_help: '离线帮助',
    language_pack: '语言包分析',
  }[value] ?? value;
}
