import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";

export interface ItemRow {
    id: string;
    source_type: 'note' | 'url';
    title: string;
    source_url: string | null;
    raw_content: string;
    status: 'pending' | 'processing' | 'complete' | 'failed';
    error_message: string | null;
    created_at: string;
}

export interface ChunkRow {
    id: string;
    item_id: string;
    chunk_index: number;
    content: string;
    embedding: Buffer;
    embedding_model: string;
    created_at: string;
}

const configuredDbPath = process.env.DB_PATH?.trim();
const dbpath = configuredDbPath
    ? configuredDbPath
    : path.join(path.resolve(process.cwd(), 'data'), 'knowledge_base.db');

if (dbpath !== ':memory:') {
    fs.mkdirSync(path.dirname(dbpath), { recursive: true });
}

export const db = new Database(dbpath);

db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

db.exec(`
  CREATE TABLE IF NOT EXISTS items (
    id TEXT PRIMARY KEY,
    source_type TEXT NOT NULL CHECK(source_type IN ('note', 'url')),
    title TEXT NOT NULL,
    source_url TEXT,
    raw_content TEXT NOT NULL,
    status TEXT NOT NULL CHECK(status IN ('pending', 'processing', 'complete', 'failed')),
    error_message TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS chunks (
    id TEXT PRIMARY KEY,
    item_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
    chunk_index INTEGER NOT NULL,
    content TEXT NOT NULL,
    embedding BLOB NOT NULL,
    embedding_model TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );

  CREATE INDEX IF NOT EXISTS idx_chunks_item_id ON chunks(item_id);
`);