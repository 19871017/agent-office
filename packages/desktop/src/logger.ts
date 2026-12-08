import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export type DesktopLogLevel = 'INFO' | 'WARN' | 'ERROR';

const MAX_LOG_SIZE_BYTES = 5 * 1024 * 1024;

/** 获取持久化日志目录（~/.agenthub/logs） */
export function getDesktopLogDir(): string {
  return path.join(os.homedir(), '.agenthub', 'logs');
}

function serializeDetail(detail: unknown): string {
  if (detail === undefined || detail === null) return '';
  if (detail instanceof Error) {
    return detail.stack || detail.message || String(detail);
  }
  if (typeof detail === 'string') {
    return detail;
  }
  try {
    return JSON.stringify(detail);
  } catch {
    return String(detail);
  }
}

function rotateLogFile(filePath: string, prevPath: string): void {
  if (!fs.existsSync(filePath)) return;
  const stat = fs.statSync(filePath);
  if (stat.size < MAX_LOG_SIZE_BYTES) return;
  if (fs.existsSync(prevPath)) {
    fs.rmSync(prevPath, { force: true });
  }
  fs.renameSync(filePath, prevPath);
}

/**
 * 向 ~/.agenthub/logs/<fileName> 持久化追加一条桌面端运行日志。
 * 全程静默 try/catch 保护，避免日志写盘异常影响主进程或子内核托管。
 */
export function appendDesktopLog(
  fileName: 'desktop-main.log' | 'desktop-kernel.log',
  level: DesktopLogLevel,
  scope: string,
  message: string,
  detail?: unknown
): void {
  try {
    const logDir = getDesktopLogDir();
    if (!fs.existsSync(logDir)) {
      fs.mkdirSync(logDir, { recursive: true });
    }
    const logFile = path.join(logDir, fileName);
    const prevFile = path.join(logDir, fileName.replace(/\.log$/i, '.prev.log'));
    rotateLogFile(logFile, prevFile);

    const ts = new Date().toISOString();
    const detailText = serializeDetail(detail);
    const header = `[${ts}] [pid:${process.pid}] [${level}] [${scope}] ${message}`;
    const line = detailText ? `${header}\n${detailText}\n` : `${header}\n`;
    fs.appendFileSync(logFile, line, 'utf8');
  } catch {
    // 静默兜底
  }
}
