import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import {
    createNoteItem,
    createUrlItem,
    deleteItem,
    getItemById,
    listItems,
    queryKnowledgeBase,
} from '../services/inboxServices.js';

const ingestSchema = z.discriminatedUnion('type', [
    z.object({
        type: z.literal('note'),
        title: z.string().trim().max(200).optional(),
        content: z
            .string()
            .trim()
            .min(1, 'Note content cannot be empty.')
            .max(100_000, 'Note content exceeds 100,000 characters.'),
    }),
    z.object({
        type: z.literal('url'),
        title: z.string().trim().max(200).optional(),
        url: z
            .string()
            .trim()
            .min(1, 'URL cannot be empty.')
            .max(2048, 'URL is too long.'),
    }),
]);

const querySchema = z.object({
    question: z
        .string()
        .trim()
        .min(1, 'Question cannot be empty.')
        .max(2000, 'Question is too long.'),
    topK: z.number().int().min(1).max(10).optional(),
});

function sendError(
    res: Response,
    status: number,
    code: string,
    message: string,
    details?: unknown
): void {
    res.status(status).json({
        error: {
            code,
            message,
            ...(details !== undefined ? { details } : {}),
            requestId: res.locals.requestId ?? null,
        },
    });
}

export const inboxRouter = Router();

inboxRouter.post('/ingest', (req: Request, res: Response) => {
    const parsed = ingestSchema.safeParse(req.body);
    if (!parsed.success) {
        sendError(
            res,
            400,
            'INVALID_INPUT',
            parsed.error.issues[0]?.message ?? 'Invalid request body.',
            parsed.error.issues
        );
        return;
    }

    const item =
        parsed.data.type === 'note'
            ? createNoteItem(parsed.data.content, parsed.data.title)
            : createUrlItem(parsed.data.url, parsed.data.title);

    res.status(202).location(`/items/${item.id}`).json({ item });
});

inboxRouter.get('/items', (_req: Request, res: Response) => {
    const items = listItems();
    res.json({ items });
});

inboxRouter.get('/items/:id', (req: Request<{ id: string }>, res: Response) => {
    const item = getItemById(req.params.id);
    if (!item) {
        sendError(res, 404, 'NOT_FOUND', 'Item not found.');
        return;
    }
    res.json({ item });
});

inboxRouter.delete('/items/:id', (req: Request<{ id: string }>, res: Response) => {
    const deleted = deleteItem(req.params.id);
    if (!deleted) {
        sendError(res, 404, 'NOT_FOUND', 'Item not found.');
        return;
    }
    res.status(204).send();
});

inboxRouter.post('/query', async (req: Request, res: Response) => {
    const parsed = querySchema.safeParse(req.body);
    if (!parsed.success) {
        sendError(
            res,
            400,
            'INVALID_INPUT',
            parsed.error.issues[0]?.message ?? 'Invalid query request.',
            parsed.error.issues
        );
        return;
    }

    const result = await queryKnowledgeBase(
        parsed.data.question,
        parsed.data.topK ?? 5
    );
    res.json(result);
});