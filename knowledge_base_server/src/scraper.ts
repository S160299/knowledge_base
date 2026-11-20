import dns from 'node:dns/promises';
import net from 'node:net';
import * as cheerio from 'cheerio';

export interface ScrapedPage {
    title: string;
    content: string;
    finalUrl: string;
}

const FETCH_TIMEOUT_MS = 10_000;
const MAX_BODY_BYTES = 2 * 1024 * 1024;
const MAX_CONTENT_CHARS = 100_000;
// A real article is far longer than this; shorter text is usually a cookie banner,
// a login wall, or an empty JavaScript shell.
const MIN_CONTENT_CHARS = 200;
const MAX_REDIRECTS = 5;

function isPrivateHost(hostname: string): boolean {
    const host = hostname
        .toLowerCase()
        .replace(/^\[|\]$/g, '')
        .replace(/\.$/, '');

    if (host === 'localhost' || host.endsWith('.local') || host === '0.0.0.0') {
        return true;
    }

    if (host.includes(':')) {
        return (
            host === '::' ||
            host === '::1' ||
            host.startsWith('fc') ||
            host.startsWith('fd') ||
            host.startsWith('fe80:') ||
            host.startsWith('::ffff:')
        );
    }

    if (/^127\./.test(host) || /^10\./.test(host) || /^192\.168\./.test(host)) {
        return true;
    }
    if (/^169\.254\./.test(host)) {
        return true;
    }
    const match172 = /^172\.(\d+)\./.exec(host);
    if (match172) {
        const secondOctet = Number(match172[1]);
        if (secondOctet >= 16 && secondOctet <= 31) return true;
    }
    return false;
}

export function assertSafeUrl(rawUrl: string): URL {
    let parsed: URL;
    try {
        parsed = new URL(rawUrl);
    } catch {
        throw new Error('Invalid URL format.');
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        throw new Error('Only http and https URLs are supported.');
    }
    if (parsed.username || parsed.password) {
        throw new Error('URLs with embedded credentials are not allowed.');
    }
    if (isPrivateHost(parsed.hostname)) {
        throw new Error('Private or local network URLs are not allowed.');
    }
    return parsed;
}

// assertSafeUrl only sees the hostname text. A public-looking name can still point
// at this machine or the local network, so resolve it and check the real addresses.
async function assertPublicDns(url: URL): Promise<void> {
    const host = url.hostname.replace(/^\[|\]$/g, '');
    if (net.isIP(host)) return; // IP literals were already checked by assertSafeUrl

    let addresses: { address: string }[];
    try {
        addresses = await dns.lookup(host, { all: true });
    } catch {
        throw new Error(`Could not find the host "${host}". Check the URL.`);
    }

    if (addresses.length === 0 || addresses.some((entry) => isPrivateHost(entry.address))) {
        throw new Error('Private or local network URLs are not allowed.');
    }
}

// Pages declare their encoding in the Content-Type header or a <meta charset> tag.
// Decoding everything as UTF-8 turns "café" into "caf�" on older pages.
export function decodeBody(bytes: Buffer, contentType: string): string {
    const pattern = /charset\s*=\s*["']?([\w-]+)/i;
    const declared =
        pattern.exec(contentType)?.[1] ??
        pattern.exec(bytes.subarray(0, 2048).toString('latin1'))?.[1];

    try {
        return new TextDecoder(declared ?? 'utf-8').decode(bytes);
    } catch {
        // The page named an encoding this runtime does not know.
        return new TextDecoder('utf-8').decode(bytes);
    }
}

function normalizePageText(raw: string): string {
    return raw
        .replace(/\r\n?/g, '\n')
        .split('\n')
        .map((line) => line.replace(/[ \t]+/g, ' ').trim())
        .join('\n')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
}
function extractFromHtml(
    html: string,
    fallbackTitle: string
): { title: string; content: string } {
    const $ = cheerio.load(html);
    const title = $('title').first().text().replace(/\s+/g, ' ').trim() || fallbackTitle;
    $('script, style, noscript, iframe, svg, nav, footer, header, aside').remove();
    $('br, div, section').after('\n');
    $('p, h1, h2, h3, h4, h5, h6, li, blockquote, pre, tr').after('\n\n');
    const mainText = normalizePageText($('article, main').first().text());
    const bodyText = normalizePageText($('body').text());
    const chosen = mainText.length >= 200 ? mainText : bodyText;
    return {
        title,
        content: chosen.slice(0, MAX_CONTENT_CHARS),
    };
}
async function fetchWithSafeRedirects(rawUrl: string): Promise<{
    response: Response;
    finalUrl: string;
}> {
    let currentUrl = assertSafeUrl(rawUrl);

    for (let hops = 0; hops <= MAX_REDIRECTS; hops++) {
        await assertPublicDns(currentUrl);

        const response = await fetch(currentUrl, {
            redirect: 'manual',
            signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
            headers: {
                'User-Agent': 'KnowledgeBaseBot/1.0',
                Accept: 'text/html,application/xhtml+xml,text/plain;q=0.9',
            },
        });

        if (response.status >= 300 && response.status < 400) {
            const location = response.headers.get('location');
            if (!location) {
                throw new Error(`Redirect (${response.status}) missing Location header.`);
            }
            await response.body?.cancel();
            currentUrl = assertSafeUrl(new URL(location, currentUrl).toString());
            continue;
        }

        return { response, finalUrl: currentUrl.toString() };
    }

    throw new Error('Too many redirects while fetching URL.');
}

async function readBodyWithLimit(
    response: Response,
    maxBytes: number
): Promise<Buffer> {
    const contentLength = Number(response.headers.get('content-length') || 0);
    if (contentLength > maxBytes) {
        throw new Error('Page is too large to ingest (over 2 MB).');
    }

    if (!response.body) return Buffer.alloc(0);

    const reader = response.body.getReader();
    const parts: Uint8Array[] = [];
    let totalBytes = 0;

    while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        totalBytes += value.byteLength;
        if (totalBytes > maxBytes) {
            await reader.cancel();
            throw new Error('Page is too large to ingest (over 2 MB).');
        }
        parts.push(value);
    }

    return Buffer.concat(parts);
}

export async function fetchUrlContent(rawUrl: string): Promise<ScrapedPage> {
    const { response, finalUrl } = await fetchWithSafeRedirects(rawUrl);
    const initialHost = new URL(finalUrl).hostname;

    if (!response.ok) {
        throw new Error(`Failed to fetch URL (HTTP ${response.status}).`);
    }
    const contentType = (response.headers.get('content-type') || '').toLowerCase();
    const isText = contentType.includes('text/plain');
    const isHtml =
        contentType.includes('text/html') ||
        contentType.includes('application/xhtml+xml') ||
        contentType === '';
    if (!isText && !isHtml) {
        throw new Error(`Unsupported content type: ${contentType}`);
    }

    const buffer = await readBodyWithLimit(response, MAX_BODY_BYTES);
    const rawBody = decodeBody(buffer, contentType);
    const extracted = isText
        ? {
            title: initialHost,
            content: normalizePageText(rawBody).slice(0, MAX_CONTENT_CHARS),
        }
        : extractFromHtml(rawBody, initialHost);
    if (extracted.content.length < MIN_CONTENT_CHARS) {
        throw new Error(
            'Could not extract enough readable text from this URL (the page may be empty, behind a login or cookie wall, or need JavaScript).'
        );
    }
    return {
        title: extracted.title,
        content: extracted.content,
        finalUrl,
    };
}