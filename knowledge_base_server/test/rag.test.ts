import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

// Point SQLite at an in-memory DB before importing inboxServices so tests never touch data/knowledge_base.db.
process.env.DB_PATH = ':memory:';
const { extractCitedIndices } = await import('../src/services/inboxServices.js');

describe('RAG citation helpers', () => {
    it('extractCitedIndices extracts single, adjacent, and comma-separated valid citations only', () => {
        const cited = extractCitedIndices(
            'Claim one [1]. Claim two [2][3]. Combined [1, 4]. Out of bounds [0] [99].',
            4
        );
        assert.deepEqual([...cited].sort((a, b) => a - b), [1, 2, 3, 4]);
    });

    it('extractCitedIndices returns empty set when nothing valid is cited', () => {
        assert.equal(extractCitedIndices('No citations here [0] [6].', 5).size, 0);
    });
});
