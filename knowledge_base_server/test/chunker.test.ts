import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { chunkText } from '../src/chunker.js';

describe('chunkText', () => {
    it('returns empty array for blank input', () => {
        assert.deepEqual(chunkText(''), []);
        assert.deepEqual(chunkText('   \n\n  \t '), []);
    });

    it('packs short paragraphs into a single chunk while preserving paragraph breaks', () => {
        const text = 'First sentence. Second sentence.\n\nThird sentence!';
        const chunks = chunkText(text, 200, 40);
        assert.equal(chunks.length, 1);
        assert.equal(chunks[0], 'First sentence. Second sentence.\n\nThird sentence!');
    });

    it('preserves trailing sentence overlap across chunks', () => {
        const text = [
            'Cats sleep most of the day.',
            'Dogs love playing in parks.',
            'Birds sing early in the morning.',
            'Fish swim quietly underwater.',
        ].join(' ');

        const chunks = chunkText(text, 60, 35);
        assert.equal(chunks.length >= 2, true);
        assert.ok(chunks[0].includes('Dogs love playing in parks.'));
        assert.ok(chunks[1].startsWith('Dogs love playing in parks.'));
    });

    it('never produces a chunk longer than maxChars', () => {
        // A short sentence followed by one that nearly fills the budget used to
        // carry the short one over as overlap and overflow (1,141 for a 1,000 limit).
        const text = `${'A'.repeat(139)}. ${'B'.repeat(999)}.`;
        const chunks = chunkText(text, 1000, 150);
        assert.deepEqual(
            chunks.map((c) => c.length),
            [140, 1000]
        );

        const prose = Array.from({ length: 400 }, (_, i) => `Sentence number ${i} is here.`).join(
            ' '
        );
        for (const chunk of chunkText(prose, 300, 80)) {
            assert.ok(chunk.length <= 300, `chunk of ${chunk.length} chars exceeds 300`);
        }
    });

    it('cuts an oversized sentence between words, not inside one', () => {
        const words = Array.from({ length: 60 }, (_, i) => `word${i}`).join(' ');
        const chunks = chunkText(words, 100, 0);
        assert.equal(chunks.join(' '), words);
        for (const chunk of chunks) assert.ok(chunk.length <= 100);
    });

    it('hard-splits oversized unpunctuated strings cleanly', () => {
        const blob = 'a'.repeat(120);
        const chunks = chunkText(blob, 50, 10);
        assert.deepEqual(
            chunks.map((c) => c.length),
            [50, 50, 20]
        );
    });

    it('splits CJK sentences without requiring trailing spaces', () => {
        const text = '第一句比较长的中文内容。第二句也很重要！第三句在这里？';
        const chunks = chunkText(text, 12, 0);
        assert.deepEqual(chunks, [
            '第一句比较长的中文内容。',
            '第二句也很重要！',
            '第三句在这里？',
        ]);
    });

    it('never splits a UTF-16 surrogate pair when cutting oversized text', () => {
        // Each emoji is 2 UTF-16 code units: odd cut=5 would split the 3rd emoji without the guard.
        const emojis = '😀'.repeat(10); // length 20
        const chunks = chunkText(emojis, 5, 0);
        for (const chunk of chunks) {
            assert.ok(chunk.length <= 5);
            for (let i = 0; i < chunk.length; i++) {
                const code = chunk.charCodeAt(i);
                const isHigh = code >= 0xd800 && code <= 0xdbff;
                const isLow = code >= 0xdc00 && code <= 0xdfff;
                if (isHigh) {
                    const next = chunk.charCodeAt(i + 1);
                    assert.ok(next >= 0xdc00 && next <= 0xdfff, 'orphan high surrogate');
                    i++;
                } else {
                    assert.equal(isLow, false, 'orphan low surrogate');
                }
            }
        }
        assert.equal(chunks.join(''), emojis);
    });

    it('uses 1200 maxChars and 200 overlapChars by default', () => {
        const s1 = `${'A'.repeat(190)}.`;
        const s2 = `${'B'.repeat(900)}.`;
        const s3 = `${'C'.repeat(250)}.`;
        // s1 (191) + 1 + s2 (901) = 1093 <= 1200; adding s3 (251) => 1345 > 1200.
        // Default overlap 200 cannot fit s2 (901), so check smaller trailing sentence fit.
        const text = `${'A'.repeat(850)}. ${'B'.repeat(180)}. ${'C'.repeat(300)}.`;
        const chunks = chunkText(text);
        assert.equal(chunks.length, 2);
        assert.ok(chunks[0].length <= 1200);
        assert.ok(chunks[1].startsWith(`${'B'.repeat(180)}.`), 'keeps ~181-char sentence within 200 overlap');
        assert.ok(chunks[1].includes(`${'C'.repeat(300)}.`));
        // Also ensure >1000 fits into 1 chunk under 1200 default.
        const single = chunkText(`${s1} ${s2}`);
        assert.equal(single.length, 1);
        assert.equal(single[0].length, 1093);
        void s3;
    });
});
