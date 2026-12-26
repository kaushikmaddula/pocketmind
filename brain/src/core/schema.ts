import { GENERATION_MODEL } from './generation'
/** Core's SQLite schema. Append new statements; never edit an applied one in a way that changes existing data. */
export const coreMigrations: string[] = [
  `CREATE TABLE IF NOT EXISTS kv (
    ns TEXT NOT NULL, key TEXT NOT NULL, value TEXT NOT NULL, updated_at INTEGER NOT NULL,
    PRIMARY KEY (ns, key))`,

  `CREATE TABLE IF NOT EXISTS files (
    id TEXT PRIMARY KEY, mime TEXT NOT NULL, name TEXT NOT NULL, size INTEGER NOT NULL,
    backend TEXT NOT NULL, created_at INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS file_chunks (
    file_id TEXT NOT NULL, idx INTEGER NOT NULL, data BLOB NOT NULL, PRIMARY KEY (file_id, idx))`,

  `CREATE TABLE IF NOT EXISTS attachments (
    id TEXT PRIMARY KEY, kind TEXT NOT NULL, name TEXT NOT NULL, mime TEXT NOT NULL, size INTEGER NOT NULL,
    width INTEGER, height INTEGER, created_at INTEGER NOT NULL)`,

  `CREATE TABLE IF NOT EXISTS timers (key TEXT PRIMARY KEY, at INTEGER NOT NULL, attempts INTEGER NOT NULL DEFAULT 0)`,

  `CREATE TABLE IF NOT EXISTS conversations (
    id TEXT PRIMARY KEY, title TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
    assistant_id TEXT, project_id TEXT, pinned INTEGER NOT NULL DEFAULT 0, archived INTEGER NOT NULL DEFAULT 0,
    incognito INTEGER NOT NULL DEFAULT 0, model TEXT, effort TEXT, instructions TEXT, preview TEXT,
    branch_of TEXT, head_message_id TEXT, summary TEXT, summary_upto TEXT, title_auto INTEGER NOT NULL DEFAULT 1)`,
  `CREATE INDEX IF NOT EXISTS conversations_order ON conversations (pinned DESC, updated_at DESC, id DESC)`,
  `CREATE INDEX IF NOT EXISTS conversations_project ON conversations (project_id, updated_at DESC)`,

  `CREATE TABLE IF NOT EXISTS messages (
    id TEXT PRIMARY KEY, conversation_id TEXT NOT NULL, parent_id TEXT, role TEXT NOT NULL, text TEXT NOT NULL,
    reasoning TEXT, attachments TEXT, citations TEXT, steps TEXT, artifacts TEXT, images TEXT, model TEXT,
    usage TEXT, status TEXT NOT NULL, error TEXT, feedback TEXT, memory_note TEXT,
    created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS messages_conv ON messages (conversation_id, created_at)`,
  `CREATE INDEX IF NOT EXISTS messages_parent ON messages (parent_id)`,

  `CREATE VIRTUAL TABLE IF NOT EXISTS messages_fts USING fts5(
    text, message_id UNINDEXED, conversation_id UNINDEXED, tokenize = 'unicode61 remove_diacritics 2')`,
  `CREATE TRIGGER IF NOT EXISTS messages_fts_ai AFTER INSERT ON messages BEGIN
    INSERT INTO messages_fts (text, message_id, conversation_id) VALUES (new.text, new.id, new.conversation_id);
  END`,
  `CREATE TRIGGER IF NOT EXISTS messages_fts_au AFTER UPDATE OF text ON messages BEGIN
    DELETE FROM messages_fts WHERE message_id = old.id;
    INSERT INTO messages_fts (text, message_id, conversation_id) VALUES (new.text, new.id, new.conversation_id);
  END`,
  `CREATE TRIGGER IF NOT EXISTS messages_fts_ad AFTER DELETE ON messages BEGIN
    DELETE FROM messages_fts WHERE message_id = old.id;
  END`,

  `CREATE TABLE IF NOT EXISTS runs (
    id TEXT PRIMARY KEY, kind TEXT NOT NULL, status TEXT NOT NULL, conversation_id TEXT, task_id TEXT,
    user_message_id TEXT, assistant_message_id TEXT, client_request_id TEXT UNIQUE, last_seq INTEGER NOT NULL DEFAULT 0,
    cost_usd REAL NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS runs_status ON runs (status)`,
  `CREATE TABLE IF NOT EXISTS run_events (
    run_id TEXT NOT NULL, seq INTEGER NOT NULL, data TEXT NOT NULL, PRIMARY KEY (run_id, seq))`,

  `CREATE TABLE IF NOT EXISTS approvals (
    id TEXT PRIMARY KEY, run_id TEXT, task_id TEXT, conversation_id TEXT, tool TEXT NOT NULL, title TEXT NOT NULL,
    preview TEXT NOT NULL, risk TEXT NOT NULL, editable TEXT, edits TEXT, status TEXT NOT NULL, result TEXT,
    created_at INTEGER NOT NULL, decided_at INTEGER)`,
  `CREATE INDEX IF NOT EXISTS approvals_status ON approvals (status, created_at DESC)`,

  `CREATE TABLE IF NOT EXISTS device_actions (
    id TEXT PRIMARY KEY, run_id TEXT, kind TEXT NOT NULL, title TEXT NOT NULL, params TEXT NOT NULL,
    conversation_id TEXT, task_id TEXT, status TEXT NOT NULL, detail TEXT, created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS device_actions_status ON device_actions (status, created_at DESC)`,

  `CREATE TABLE IF NOT EXISTS usage (
    id INTEGER PRIMARY KEY AUTOINCREMENT, run_id TEXT, feature TEXT NOT NULL, model TEXT NOT NULL,
    input_tokens INTEGER NOT NULL DEFAULT 0, output_tokens INTEGER NOT NULL DEFAULT 0,
    reasoning_tokens INTEGER NOT NULL DEFAULT 0, cached_tokens INTEGER NOT NULL DEFAULT 0,
    cost_usd REAL NOT NULL DEFAULT 0, day TEXT NOT NULL, created_at INTEGER NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS usage_day ON usage (day)`,

  `CREATE TABLE IF NOT EXISTS devices (
    token TEXT PRIMARY KEY, platform TEXT NOT NULL, name TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL)`,
  // Old messages and usage rows retain their actual model attribution.
  `UPDATE conversations SET model = '${GENERATION_MODEL}' WHERE model IS NOT NULL`,
  `UPDATE kv SET value = json_set(json_remove(value, '$.routing', '$.helperModel', '$.criticModel'),
     '$.webSearchDefault', CASE WHEN json_extract(value, '$.webSearchDefault') = 'off' THEN 'off' ELSE 'on' END)
     WHERE ns = 'core' AND key = 'settings' AND json_valid(value)`,
  `CREATE TABLE IF NOT EXISTS diagnostic_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, kind TEXT NOT NULL, run TEXT, fields TEXT NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS diagnostic_age ON diagnostic_log (at)`,
]
