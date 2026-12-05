import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

/**
 * 获取 AgentOffice 本地数据根目录 (~/.agenthub)
 */
export function getAgentHubRootDir(): string {
  return path.join(os.homedir(), '.agenthub');
}

/**
 * 获取 SQLite 数据库文件固定路径 (~/.agenthub/history.db)
 */
export function getHistoryDbPath(): string {
  return path.join(getAgentHubRootDir(), 'history.db');
}

/**
 * 初始化并打开本地 SQLite 数据库连接，自动建表及索引
 */
export function initDatabase(dbPath: string = getHistoryDbPath()): DatabaseSync {
  const dir = path.dirname(dbPath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }

  const db = new DatabaseSync(dbPath, {
    enableForeignKeyConstraints: true,
    timeout: 5000,
  });

  // 开启 WAL 模式提高并发读写性能
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');

  // 建表语句
  db.exec(`
    CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      workspace_path TEXT NOT NULL,
      supervisor_agent_id TEXT NOT NULL,
      require_plan_approval INTEGER NOT NULL DEFAULT 1,
      plan_status TEXT NOT NULL DEFAULT 'IDLE',
      progress INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS messages (
      id TEXT PRIMARY KEY,
      session_id TEXT NOT NULL,
      sender_id TEXT NOT NULL,
      sender_name TEXT,
      type TEXT NOT NULL,
      content TEXT NOT NULL,
      attachments_json TEXT NOT NULL DEFAULT '[]',
      skill_used TEXT,
      plan_payload_json TEXT,
      linked_thread_id TEXT,
      timestamp INTEGER NOT NULL,
      FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_messages_session_time
      ON messages(session_id, timestamp ASC);

    CREATE TABLE IF NOT EXISTS thread_nodes (
      id TEXT PRIMARY KEY,
      session_id TEXT NOT NULL,
      agent_id TEXT NOT NULL,
      agent_name TEXT NOT NULL,
      title TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'PENDING',
      progress INTEGER NOT NULL DEFAULT 0,
      execution_spec TEXT NOT NULL DEFAULT '',
      target_files_json TEXT NOT NULL DEFAULT '[]',
      attachments_json TEXT NOT NULL DEFAULT '[]',
      latest_line TEXT NOT NULL DEFAULT '',
      log_snapshot TEXT NOT NULL DEFAULT '',
      receipt_json TEXT,
      attempt INTEGER NOT NULL DEFAULT 1,
      max_attempts INTEGER NOT NULL DEFAULT 3,
      rework_reason TEXT,
      worktree_path TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_threads_session_created
      ON thread_nodes(session_id, created_at ASC);

    CREATE TABLE IF NOT EXISTS attachments (
      id TEXT PRIMARY KEY,
      session_id TEXT NOT NULL,
      filename TEXT NOT NULL,
      original_name TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      size INTEGER NOT NULL,
      kind TEXT NOT NULL,
      local_path TEXT NOT NULL,
      url TEXT NOT NULL,
      preview_text TEXT,
      created_at INTEGER NOT NULL,
      FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_attachments_session
      ON attachments(session_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS project_memories (
      id TEXT PRIMARY KEY,
      workspace_path TEXT NOT NULL,
      rule_summary TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_memories_workspace
      ON project_memories(workspace_path, updated_at DESC);

    CREATE TABLE IF NOT EXISTS providers (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      type TEXT NOT NULL,
      base_url TEXT NOT NULL,
      api_key TEXT NOT NULL,
      models_json TEXT NOT NULL DEFAULT '[]',
      selected_model TEXT,
      is_verified INTEGER NOT NULL DEFAULT 0,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS custom_agents (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      display_name TEXT NOT NULL,
      provider_id TEXT NOT NULL,
      model_id TEXT NOT NULL,
      system_prompt TEXT,
      role_tag TEXT,
      created_at INTEGER NOT NULL,
      FOREIGN KEY (provider_id) REFERENCES providers(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS app_settings (
      key TEXT PRIMARY KEY,
      value_json TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    );
  `);

  return db;
}
