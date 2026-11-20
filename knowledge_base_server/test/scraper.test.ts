import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { assertSafeUrl, decodeBody } from '../src/scraper.js';

describe('assertSafeUrl', () => {
    it('allows valid public http/https URLs including fc/fd domains', () => {
        assert.equal(assertSafeUrl('https://fdic.gov/news').hostname, 'fdic.gov');
        assert.equal(assertSafeUrl('https://fcbarcelona.com').hostname, 'fcbarcelona.com');
        assert.equal(
            assertSafeUrl('https://en.wikipedia.org/wiki/Retrieval-augmented_generation').hostname,
            'en.wikipedia.org'
        );
    });

    it('rejects non-http protocols and embedded credentials', () => {
        assert.throws(() => assertSafeUrl('file:///etc/passwd'));
        assert.throws(() => assertSafeUrl('ftp://example.com/file'));
        assert.throws(() => assertSafeUrl('https://user:pass@example.com'));
    });

    it('rejects localhost, loopback, private IPv4, link-local, and private IPv6 hosts', () => {
        const blocked = [
            'http://localhost:3000',
            'http://localhost.',
            'http://127.0.0.1:8080',
            'http://10.0.0.5',
            'http://172.16.0.1',
            'http://172.31.255.255',
            'http://192.168.1.1',
            'http://169.254.169.254/latest/meta-data/',
            'http://[::1]:3000',
            'http://[::ffff:127.0.0.1]',
            'http://[fc00::1]',
        ];

        for (const url of blocked) {
            assert.throws(() => assertSafeUrl(url), `Expected ${url} to be blocked`);
        }
    });
});

describe('decodeBody', () => {
    it('uses the charset from the Content-Type header', () => {
        const bytes = Buffer.from('Le caf\u00e9 du r\u00e9sum\u00e9', 'latin1');
        assert.equal(decodeBody(bytes, 'text/html; charset=iso-8859-1'), 'Le caf\u00e9 du r\u00e9sum\u00e9');
    });

    it('falls back to a <meta charset> tag, then to UTF-8', () => {
        const meta = Buffer.from('<meta charset="windows-1252"><p>na\u00efve</p>', 'latin1');
        assert.ok(decodeBody(meta, 'text/html').includes('na\u00efve'));

        const utf8 = Buffer.from('<p>caf\u00e9 \u0c24\u0c46\u0c32\u0c41\u0c17\u0c41</p>', 'utf8');
        assert.equal(decodeBody(utf8, 'text/html'), '<p>caf\u00e9 \u0c24\u0c46\u0c32\u0c41\u0c17\u0c41</p>');
    });

    it('does not throw on an encoding name it does not know', () => {
        const bytes = Buffer.from('plain text', 'utf8');
        assert.equal(decodeBody(bytes, 'text/html; charset=not-a-real-charset'), 'plain text');
    });
});
