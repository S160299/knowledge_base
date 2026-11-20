import crypto from 'node:crypto';
import { db, type ChunkRow, type ItemRow } from '../db.js';
import { chunkText } from '../chunker.js';
import { assertSafeUrl, fetchUrlContent } from '../scraper.js';
import {
    bufferToVector,
    dotProduct,
    embedDocuments,
    embedQuery,
    EMBEDDING_MODEL,
    generateRagAnswer,
    UpstreamError,
    vectorToBuffer,
    type ContextSource,
} from '../gemini.js';

export class BadRequestError extends Error {
    constructor(message: string) {
        super(message);
        this.name = 'BadRequestError';
    }
}

export class DuplicateError extends Error {
    constructor(message: string) {
        super(message);
        this.name = 'DuplicateError';
    }
}

// Ingestion runs after the HTTP response, so its failure is shown next to the item.
// Turn technical errors into a sentence a user can act on; the raw error is logged.
function describeIngestionError(err: unknown): string {
    if (err instanceof UpstreamError) {
        return err.status === 503
            ? 'The AI service is busy or over its rate limit. Delete this item and add it again in a minute.'
            : 'The AI service could not process this item. Check the server log and the GEMINI_API_KEY.';
    }
    if (err instanceof Error) {
        if (err.name === 'TimeoutError' || err.name === 'AbortError') {
            return 'The page took longer than 10 seconds to respond.';
        }
        if (err.message === 'fetch failed') {
            return 'Could not reach the page. Check that the URL is correct and the site is up.';
        }
        return err.message;
    }
    return String(err);
}

export interface ItemSummary extends ItemRow {
    chunk_count: number;
}

export interface CitationSource {
    index: number;
    chunkId: string;
    itemId: string;
    title: string;
    sourceType: 'note' | 'url';
    sourceUrl: string | null;
    score: number;
    cited: boolean;
    snippet: string;
}

export interface QueryResult {
    answer: string;
    answerFound: boolean;
    model: string | null;
    sources: CitationSource[];
}

interface EmbeddingScanRow {
    chunk_id: string;
    embedding: Buffer;
}

interface HydratedChunkRow
    extends Pick<ChunkRow, 'item_id' | 'chunk_index' | 'content'>,
        Pick<ItemRow, 'title' | 'source_type' | 'source_url'> {
    chunk_id: string;
}

const MAX_CONCURRENCY = 2;
// Calibrated for gemini-embedding-2 at 768 dims: across test questions, unrelated
// ones scored ~0.51-0.59 against chunks while covered ones scored 0.68+.
const MIN_SIMILARITY = 0.6;
export const NOTHING_SAVED_MSG =
    'There is no saved content to search yet. Add a note or a URL, wait for it to finish processing, then ask again.';
export const NOT_COVERED_MSG = 'The saved content does not cover this question.';

const pendingQueue: string[] = [];
const queuedIds = new Set<string>();
let activeWorkers = 0;

function enqueueIngestion(itemId: string): void {
    if (queuedIds.has(itemId)) return;
    queuedIds.add(itemId);
    pendingQueue.push(itemId);
    drainQueue();
}

function drainQueue(): void {
    while (activeWorkers < MAX_CONCURRENCY && pendingQueue.length > 0) {
        const nextId = pendingQueue.shift();
        if (!nextId) continue;

        activeWorkers++;
        void processItem(nextId).finally(() => {
            activeWorkers--;
            queuedIds.delete(nextId);
            drainQueue();
        });
    }
}

async function processItem(itemId: string): Promise<void> {
    const item = db
        .prepare<[string], ItemRow>('SELECT * FROM items WHERE id = ?')
        .get(itemId);
    if (!item) return;

    db.prepare(
        `UPDATE items SET status = 'processing', error_message = NULL WHERE id = ?`
    ).run(itemId);

    try {
        let title = item.title;
        let textToIndex = item.raw_content;
        let sourceUrl = item.source_url;

        if (item.source_type === 'url') {
            if (!item.source_url) {
                throw new Error('Missing URL on item.');
            }
            const scraped = await fetchUrlContent(item.source_url);
            textToIndex = scraped.content;
            sourceUrl = scraped.finalUrl;

            const defaultHost = new URL(item.source_url).hostname;
            if (title === defaultHost) {
                title = scraped.title;
            }

            db.prepare(
                `UPDATE items SET title = ?, source_url = ?, raw_content = ? WHERE id = ?`
            ).run(title, sourceUrl, textToIndex, itemId);
        }

        const chunks = chunkText(textToIndex);
        if (chunks.length === 0) {
            throw new Error('No readable text chunks could be created.');
        }

        const vectors = await embedDocuments(title, chunks);

        const saveChunksTx = db.transaction(
            (chunksToSave: string[], vectorsToSave: Float32Array[]): boolean => {
                const exists = db
                    .prepare<[string], { id: string }>('SELECT id FROM items WHERE id = ?')
                    .get(itemId);
                if (!exists) return false;

                db.prepare('DELETE FROM chunks WHERE item_id = ?').run(itemId);

                const insertChunk = db.prepare(`
                    INSERT INTO chunks (id, item_id, chunk_index, content, embedding, embedding_model, created_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?)
                `);

                const now = new Date().toISOString();
                for (let i = 0; i < chunksToSave.length; i++) {
                    insertChunk.run(
                        crypto.randomUUID(),
                        itemId,
                        i,
                        chunksToSave[i],
                        vectorToBuffer(vectorsToSave[i]),
                        EMBEDDING_MODEL,
                        now
                    );
                }

                db.prepare(
                    `UPDATE items SET status = 'complete', error_message = NULL WHERE id = ?`
                ).run(itemId);

                return true;
            }
        );

        const saved = saveChunksTx(chunks, vectors);
        if (!saved) return;

        console.log(
            JSON.stringify({
                level: 'info',
                event: 'ingestion_complete',
                itemId,
                sourceType: item.source_type,
                chunkCount: chunks.length,
            })
        );
    } catch (err) {
        const rawMessage = err instanceof Error ? err.message : String(err);
        db.prepare(
            `UPDATE items SET status = 'failed', error_message = ? WHERE id = ?`
        ).run(describeIngestionError(err), itemId);

        console.error(
            JSON.stringify({
                level: 'error',
                event: 'ingestion_failed',
                itemId,
                error: rawMessage,
            })
        );
    }
}

export function resumePendingItems(): void {
    const rows = db
        .prepare<[], { id: string }>(
            `SELECT id FROM items WHERE status IN ('pending', 'processing') ORDER BY created_at ASC`
        )
        .all();

    for (const row of rows) {
        enqueueIngestion(row.id);
    }
}

function autoTitleFromNote(content: string): string {
    const firstLine = content.split(/\r?\n/).find((line) => line.trim())?.trim() ?? '';
    if (!firstLine) return 'Untitled Note';
    return firstLine.length > 60 ? `${firstLine.slice(0, 57)}...` : firstLine;
}

export function createNoteItem(content: string, customTitle?: string): ItemRow {
    const duplicate = db
        .prepare<[string], { id: string }>(
            `SELECT id FROM items WHERE source_type = 'note' AND raw_content = ? AND status != 'failed' LIMIT 1`
        )
        .get(content);
    if (duplicate) {
        throw new DuplicateError('This exact note is already saved.');
    }

    const id = crypto.randomUUID();
    const title = customTitle?.trim() || autoTitleFromNote(content);
    const createdAt = new Date().toISOString();

    db.prepare(`
        INSERT INTO items (id, source_type, title, source_url, raw_content, status, error_message, created_at)
        VALUES (?, 'note', ?, NULL, ?, 'pending', NULL, ?)
    `).run(id, title, content, createdAt);

    enqueueIngestion(id);

    return {
        id,
        source_type: 'note',
        title,
        source_url: null,
        raw_content: content,
        status: 'pending',
        error_message: null,
        created_at: createdAt,
    };
}

export function createUrlItem(rawUrl: string, customTitle?: string): ItemRow {
    let parsed: URL;
    try {
        parsed = assertSafeUrl(rawUrl);
    } catch (err) {
        throw new BadRequestError(
            err instanceof Error ? err.message : 'Invalid URL.'
        );
    }

    const normalizedUrl = parsed.toString();

    // A failed item does not block a new attempt at the same URL.
    const duplicate = db
        .prepare<[string], { id: string }>(
            `SELECT id FROM items WHERE source_type = 'url' AND source_url = ? AND status != 'failed' LIMIT 1`
        )
        .get(normalizedUrl);
    if (duplicate) {
        throw new DuplicateError('This URL is already saved.');
    }

    const id = crypto.randomUUID();
    const title = customTitle?.trim() || parsed.hostname;
    const createdAt = new Date().toISOString();

    db.prepare(`
        INSERT INTO items (id, source_type, title, source_url, raw_content, status, error_message, created_at)
        VALUES (?, 'url', ?, ?, '', 'pending', NULL, ?)
    `).run(id, title, normalizedUrl, createdAt);

    enqueueIngestion(id);

    return {
        id,
        source_type: 'url',
        title,
        source_url: normalizedUrl,
        raw_content: '',
        status: 'pending',
        error_message: null,
        created_at: createdAt,
    };
}

export function listItems(): ItemSummary[] {
    return db
        .prepare<[], ItemSummary>(`
            SELECT i.*, COUNT(c.id) AS chunk_count
            FROM items i
            LEFT JOIN chunks c ON c.item_id = i.id
            GROUP BY i.id
            ORDER BY i.created_at DESC
        `)
        .all();
}

export function getItemById(id: string): ItemSummary | undefined {
    return db
        .prepare<[string], ItemSummary>(`
            SELECT i.*, COUNT(c.id) AS chunk_count
            FROM items i
            LEFT JOIN chunks c ON c.item_id = i.id
            WHERE i.id = ?
            GROUP BY i.id
        `)
        .get(id);
}

export function deleteItem(id: string): boolean {
    const result = db.prepare<[string]>('DELETE FROM items WHERE id = ?').run(id);
    return result.changes > 0;
}

function notCoveredResult(): QueryResult {
    return {
        answer: NOT_COVERED_MSG,
        answerFound: false,
        model: null,
        sources: [],
    };
}

/** Finds the valid source numbers an answer cites: "[1]", "[2][3]" and "[1, 4]" all count. */
export function extractCitedIndices(answer: string, sourceCount: number): Set<number> {
    const cited = new Set<number>();
    for (const match of answer.matchAll(/\[(\d+(?:\s*,\s*\d+)*)\]/g)) {
        for (const part of match[1].split(',')) {
            const num = Number(part.trim());
            if (Number.isInteger(num) && num >= 1 && num <= sourceCount) {
                cited.add(num);
            }
        }
    }
    return cited;
}

/**
 * 2-step RAG pipeline:
 *   1. Scan vectors only, keep top-K chunks above MIN_SIMILARITY, and hydrate text/metadata.
 *   2. Generate a cited answer from those chunks; treat valid [N] citations as proof of grounding.
 */
export async function queryKnowledgeBase(
    question: string,
    topK = 5
): Promise<QueryResult> {
    const start = Date.now();

    const embeddingRows = db
        .prepare<[string], EmbeddingScanRow>(`
            SELECT c.id AS chunk_id, c.embedding
            FROM chunks c
            INNER JOIN items i ON i.id = c.item_id
            WHERE i.status = 'complete' AND c.embedding_model = ?
        `)
        .all(EMBEDDING_MODEL);

    // Nothing indexed yet: answer without spending a Gemini embedding call.
    if (embeddingRows.length === 0) {
        console.log(
            JSON.stringify({
                level: 'info',
                event: 'query_empty',
                retrievedCount: 0,
            })
        );
        return {
            answer: NOTHING_SAVED_MSG,
            answerFound: false,
            model: null,
            sources: [],
        };
    }

    const queryVec = await embedQuery(question);

    const scored = embeddingRows
        .map((row) => ({
            chunkId: row.chunk_id,
            score: dotProduct(queryVec, bufferToVector(row.embedding)),
        }))
        .sort((a, b) => b.score - a.score);

    const topScore = scored[0]?.score ?? 0;
    const best = scored
        .filter((entry) => entry.score >= MIN_SIMILARITY)
        .slice(0, topK);

    if (best.length === 0) {
        console.log(
            JSON.stringify({
                level: 'info',
                event: 'query_not_covered',
                retrievedCount: 0,
                topScore: Number(topScore.toFixed(3)),
                retrievalMs: Date.now() - start,
            })
        );
        return notCoveredResult();
    }

    const chunkIds = best.map((entry) => entry.chunkId);
    const placeholders = chunkIds.map(() => '?').join(', ');
    const hydratedRows = db
        .prepare<string[], HydratedChunkRow>(`
            SELECT
                c.id AS chunk_id,
                c.item_id,
                c.chunk_index,
                c.content,
                i.title,
                i.source_type,
                i.source_url
            FROM chunks c
            INNER JOIN items i ON i.id = c.item_id
            WHERE c.id IN (${placeholders})
        `)
        .all(...chunkIds);

    const byId = new Map(hydratedRows.map((row) => [row.chunk_id, row]));
    const retrieved = best.flatMap(({ chunkId, score }) => {
        const row = byId.get(chunkId);
        return row ? [{ row, score }] : [];
    });

    if (retrieved.length === 0) {
        return notCoveredResult();
    }

    const retrievedAt = Date.now();

    const contextSources: ContextSource[] = retrieved.map((entry, idx) => ({
        index: idx + 1,
        title: entry.row.title,
        sourceType: entry.row.source_type,
        sourceUrl: entry.row.source_url,
        content: entry.row.content,
    }));

    const { answer, model } = await generateRagAnswer(question, contextSources);
    const citedSet = extractCitedIndices(answer, retrieved.length);
    const answerFound = citedSet.size > 0;

    console.log(
        JSON.stringify({
            level: 'info',
            event: 'query_answered',
            retrievedCount: retrieved.length,
            citedCount: citedSet.size,
            topScore: Number(retrieved[0].score.toFixed(3)),
            model,
            retrievalMs: retrievedAt - start,
            generationMs: Date.now() - retrievedAt,
        })
    );

    if (!answerFound) {
        return { answer, answerFound: false, model, sources: [] };
    }

    const sources: CitationSource[] = retrieved.map((entry, idx) => {
        const index = idx + 1;
        return {
            index,
            chunkId: entry.row.chunk_id,
            itemId: entry.row.item_id,
            title: entry.row.title,
            sourceType: entry.row.source_type,
            sourceUrl: entry.row.source_url,
            score: Number(entry.score.toFixed(4)),
            cited: citedSet.has(index),
            snippet: entry.row.content,
        };
    });

    return {
        answer,
        answerFound: true,
        model,
        sources,
    };
}
