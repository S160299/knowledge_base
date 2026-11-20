import 'dotenv/config';
import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import crypto from 'node:crypto';
import cors from 'cors';
import { db } from './src/db.js';
import { UpstreamError } from './src/gemini.js';
import { inboxRouter } from './src/routes/inbox.js';
import {
    BadRequestError,
    DuplicateError,
    resumePendingItems,
} from './src/services/inboxServices.js';


const app: Express = express();
const port = Number(process.env.PORT) || 3000;

// First in the chain, so a request rejected by the JSON parser (malformed body,
// over 1 MB) still gets a request id and an access-log line.
app.use((req: Request, res: Response, next: NextFunction) => {
    const requestId = crypto.randomUUID().slice(0, 8);
    const start = Date.now();
    res.locals.requestId = requestId;

    res.on('finish', () => {
        console.log(
            JSON.stringify({
                level: 'info',
                requestId,
                method: req.method,
                path: req.originalUrl,
                status: res.statusCode,
                durationMs: Date.now() - start,
            })
        );
    });
    next();
})

app.use(cors());
app.use(express.json({ limit: '1mb' }));

app.get('/', (_req: Request, res: Response) => {
    res.json({
        ok: true,
        service: 'knowledge_base_server',
        timestamp: new Date().toISOString(),
    });
})

app.get('/health', (_req: Request, res: Response) => {
    res.json({
        ok: true,
        service: 'knowledge_base_server',
        timestamp: new Date().toISOString(),
    });
});

app.use(inboxRouter);

app.use((_req: Request, res: Response) => {
    res.status(404).json({
        error: {
            code: 'NOT_FOUND',
            message: 'Route not found.',
            requestId: res.locals.requestId ?? null,
        },
    });
});

app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    const requestId = res.locals.requestId ?? null;
    const errObj = err as { status?: number; type?: string; message?: string };

    let status = 500;
    let code = 'INTERNAL_ERROR';
    let message = 'An unexpected server error occurred.';

    if (err instanceof DuplicateError) {
        status = 409;
        code = 'DUPLICATE';
        message = err.message;
    } else if (err instanceof BadRequestError) {
        status = 400;
        code = 'BAD_REQUEST';
        message = err.message;
    } else if (errObj?.type === 'entity.parse.failed') {
        status = 400;
        code = 'INVALID_JSON';
        message = 'Malformed JSON in request body.';
    } else if (errObj?.status === 413 || errObj?.type === 'entity.too.large') {
        status = 413;
        code = 'PAYLOAD_TOO_LARGE';
        message = 'Request body exceeds 1 MB limit.';
    } else if (err instanceof UpstreamError) {
        status = err.status;
        code = status === 503 ? 'AI_UNAVAILABLE' : 'UPSTREAM_ERROR';
        message =
            status === 503
                ? 'AI service is temporarily busy. Please try again shortly.'
                : 'Upstream AI request failed.';
    } else if (err instanceof Error && err.message.includes('GEMINI_API_KEY')) {
        status = 500;
        code = 'CONFIG_ERROR';
        message = err.message;
    } else if (typeof errObj?.status === 'number' && errObj.status >= 400 && errObj.status < 500) {
        // Express marks its own client errors (e.g. broken percent-encoding in the path) with a 4xx status.
        status = errObj.status;
        code = 'BAD_REQUEST';
        message = 'The request could not be understood.';
    }

    console.error(
        JSON.stringify({
            level: 'error',
            requestId,
            status,
            code,
            error: err instanceof Error ? err.message : String(err),
        })
    );

    res.status(status).json({
        error: { code, message, requestId },
    });
});

const server = app.listen(port, (err?: Error) => {
    // Express 5 also calls this when startup fails (for example, the port is taken).
    // The 'error' handler below reports that case; do not claim to be listening.
    if (err) return;

    console.log(
        JSON.stringify({
            level: 'info',
            message: `Server listening on http://localhost:${port}`,
        })
    );
    resumePendingItems();
});

server.on('error', (err: NodeJS.ErrnoException) => {
    console.error(
        JSON.stringify({
            level: 'error',
            event: 'server_error',
            code: err.code ?? 'UNKNOWN',
            error: err.message,
        })
    );
    process.exit(1);
});

function shutdown(signal: string): void {
    console.log(JSON.stringify({ level: 'info', event: 'shutdown', signal }));
    server.close(() => {
        db.close();
        process.exit(0);
    });
    setTimeout(() => process.exit(1), 5000).unref();
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));