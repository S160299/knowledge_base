export type SourceType = "note" | "url"
export type ItemStatus = "pending" | "processing" | "complete" | "failed"

export interface ItemSummary {
  id: string
  source_type: SourceType
  title: string
  source_url: string | null
  raw_content: string
  status: ItemStatus
  error_message: string | null
  created_at: string
  chunk_count: number
}

export interface CitationSource {
  index: number
  chunkId: string
  itemId: string
  title: string
  sourceType: SourceType
  sourceUrl: string | null
  score: number
  cited: boolean
  snippet: string
}

export interface QueryResult {
  answer: string
  answerFound: boolean
  model: string | null
  sources: CitationSource[]
}

export class ApiError extends Error {
  readonly status: number
  readonly code: string

  constructor(message: string, status: number, code = "API_ERROR") {
    super(message)
    this.name = "ApiError"
    this.status = status
    this.code = code
  }
}

const API_BASE =
  (import.meta.env.VITE_API_URL as string | undefined)?.replace(/\/$/, "") ||
  "http://localhost:3000"

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response
  try {
    res = await fetch(`${API_BASE}${path}`, {
      ...init,
      headers: {
        ...(init?.body ? { "Content-Type": "application/json" } : {}),
        ...init?.headers,
      },
    })
  } catch {
    // fetch only throws when there was no response at all: the server is down
    // or unreachable. The browser's own text ("Failed to fetch") helps no one.
    throw new ApiError(
      `Could not reach the server at ${API_BASE}. Check that it is running.`,
      0,
      "NETWORK_ERROR"
    )
  }

  if (res.status === 204) {
    return undefined as T
  }

  let payload: unknown
  try {
    payload = await res.json()
  } catch {
    payload = null
  }

  if (!res.ok) {
    const errBody = payload as {
      error?: { code?: string; message?: string }
    } | null
    throw new ApiError(
      errBody?.error?.message || `Request failed (${res.status})`,
      res.status,
      errBody?.error?.code || "HTTP_ERROR"
    )
  }

  return payload as T
}

export async function fetchItems(): Promise<ItemSummary[]> {
  const data = await request<{ items: ItemSummary[] }>("/items")
  return data.items
}

export async function ingestNote(
  content: string,
  title?: string
): Promise<ItemSummary> {
  const data = await request<{ item: Omit<ItemSummary, "chunk_count"> }>(
    "/ingest",
    {
      method: "POST",
      body: JSON.stringify({
        type: "note",
        content,
        ...(title?.trim() ? { title: title.trim() } : {}),
      }),
    }
  )
  return { ...data.item, chunk_count: 0 }
}

export async function ingestUrl(
  url: string,
  title?: string
): Promise<ItemSummary> {
  const data = await request<{ item: Omit<ItemSummary, "chunk_count"> }>(
    "/ingest",
    {
      method: "POST",
      body: JSON.stringify({
        type: "url",
        url,
        ...(title?.trim() ? { title: title.trim() } : {}),
      }),
    }
  )
  return { ...data.item, chunk_count: 0 }
}

export function deleteItem(id: string): Promise<void> {
  return request<void>(`/items/${encodeURIComponent(id)}`, {
    method: "DELETE",
  })
}

export function queryInbox(
  question: string,
  topK = 5
): Promise<QueryResult> {
  return request<QueryResult>("/query", {
    method: "POST",
    body: JSON.stringify({ question, topK }),
  })
}
