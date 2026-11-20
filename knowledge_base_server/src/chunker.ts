/**
 * Sentence-aware chunking with a character budget.
 *
 * - A sentence is the smallest unit: chunks never start or end mid-sentence
 *   (unless a single sentence is longer than the whole budget).
 * - Sentences are packed greedily up to `maxChars`; paragraph breaks are kept.
 * - Each chunk starts by repeating the last sentence(s) of the previous one,
 *   up to `overlapChars`, so a fact split across a boundary is still retrievable.
 *
 * 1,200 chars is roughly 300 tokens of English: small enough that each chunk is
 * about one idea, and well under the embedding model's input limit.
 */
const DEFAULT_MAX_CHARS = 1200;
const DEFAULT_OVERLAP_CHARS = 200;

interface Unit {
    text: string;
    startsParagraph: boolean;
}

const PARAGRAPH_BREAK = /\n{2,}/;
// CJK sentence marks are not followed by a space, so they end a sentence with or without one.
const SENTENCE_BREAK = /(?<=[.!?])\s+|(?<=[。！？])\s*/;

export function normalizeText(text: string): string {
    return text
        .replace(/\r\n?/g, '\n')
        .replace(/[ \t\u00a0]+/g, ' ')
        .replace(/ ?\n ?/g, '\n')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
}

// Last resort for a "sentence" longer than a whole chunk (logs, lists, minified text).
// Cuts at the last space/newline before the limit so words stay whole; text with no breaks
// at all is cut at the limit while keeping UTF-16 surrogate pairs intact.
function splitOversized(text: string, maxChars: number): string[] {
    const pieces: string[] = [];
    let rest = text;

    while (rest.length > maxChars) {
        const lastBreak = Math.max(
            rest.lastIndexOf(' ', maxChars),
            rest.lastIndexOf('\n', maxChars)
        );
        let cut = lastBreak > maxChars / 2 ? lastBreak : maxChars;
        // Never cut between the two halves of a UTF-16 surrogate pair (emoji, rarer CJK).
        const before = rest.charCodeAt(cut - 1);
        if (cut > 1 && before >= 0xd800 && before <= 0xdbff) {
            cut -= 1;
        }
        const head = rest.slice(0, cut).trim();
        if (head) pieces.push(head);
        rest = rest.slice(cut).trim();
    }

    if (rest) pieces.push(rest);
    return pieces;
}

function toUnits(text: string, maxChars: number): Unit[] {
    const units: Unit[] = [];

    for (const paragraph of text.split(PARAGRAPH_BREAK)) {
        let startsParagraph = true;
        for (const sentence of paragraph.split(SENTENCE_BREAK)) {
            for (const piece of splitOversized(sentence.trim(), maxChars)) {
                if (!piece) continue;
                units.push({ text: piece, startsParagraph });
                startsParagraph = false;
            }
        }
    }

    return units;
}

function joinUnits(units: Unit[]): string {
    return units
        .map((unit, i) => (i === 0 ? '' : unit.startsParagraph ? '\n\n' : ' ') + unit.text)
        .join('');
}

function overlapTail(units: Unit[], overlapChars: number): Unit[] {
    const tail: Unit[] = [];
    // Stop at index 1: repeating the whole previous chunk would add nothing.
    for (let i = units.length - 1; i >= 1; i--) {
        const candidate = [units[i], ...tail];
        if (joinUnits(candidate).length > overlapChars) break;
        tail.unshift(units[i]);
    }
    return tail;
}

export function chunkText(
    rawText: string,
    maxChars = DEFAULT_MAX_CHARS,
    overlapChars = DEFAULT_OVERLAP_CHARS
): string[] {
    const text = normalizeText(rawText);
    if (!text) return [];

    const chunks: string[] = [];
    let current: Unit[] = [];

    for (const unit of toUnits(text, maxChars)) {
        if (current.length > 0 && joinUnits([...current, unit]).length > maxChars) {
            chunks.push(joinUnits(current));
            // Overlap is a bonus, the size limit is a promise: drop the overlap
            // if carrying it would push the next chunk past maxChars.
            current = overlapTail(current, overlapChars);
            if (joinUnits([...current, unit]).length > maxChars) {
                current = [];
            }
        }
        current.push(unit);
    }

    if (current.length > 0) {
        chunks.push(joinUnits(current));
    }

    return chunks;
}
