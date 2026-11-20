import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { bufferToVector, dotProduct, vectorToBuffer } from '../src/gemini.js';

describe('vector serialization and similarity math', () => {
    it('round-trips Float32Array through Buffer even when unaligned', () => {
        const original = new Float32Array([0.6, -0.8, 0.25, 0.125]);
        const packed = vectorToBuffer(original);

        // Simulate a SQLite Buffer slice whose byteOffset is not divisible by 4.
        const padded = Buffer.concat([Buffer.from([0xaa]), packed]);
        const unaligned = padded.subarray(1);

        const restored = bufferToVector(unaligned);
        assert.equal(restored.length, original.length);
        for (let i = 0; i < original.length; i++) {
            assert.ok(Math.abs(restored[i] - original[i]) < 1e-6);
        }
    });

    it('computes accurate dot products for unit vectors', () => {
        const a = new Float32Array([0.6, 0.8]);
        const b = new Float32Array([0.6, 0.8]);
        const ortho = new Float32Array([-0.8, 0.6]);
        const opposite = new Float32Array([-0.6, -0.8]);

        assert.ok(Math.abs(dotProduct(a, b) - 1) < 1e-6);
        assert.ok(Math.abs(dotProduct(a, ortho)) < 1e-6);
        assert.ok(Math.abs(dotProduct(a, opposite) + 1) < 1e-6);
    });
});
