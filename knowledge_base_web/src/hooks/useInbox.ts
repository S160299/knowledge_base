import { useCallback, useEffect, useState } from "react"
import {
  deleteItem,
  fetchItems,
  ingestNote,
  ingestUrl,
  type ItemSummary,
} from "@/lib/api"

const POLL_INTERVAL_MS = 1500

export function useInbox() {
  const [items, setItems] = useState<ItemSummary[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const refresh = useCallback(async () => {
    try {
      const nextItems = await fetchItems()
      setItems(nextItems)
      setError(null)
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load items.")
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    let cancelled = false

    async function loadInitial() {
      try {
        const nextItems = await fetchItems()
        if (!cancelled) {
          setItems(nextItems)
          setError(null)
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Failed to load items.")
        }
      } finally {
        if (!cancelled) {
          setLoading(false)
        }
      }
    }

    void loadInitial()

    return () => {
      cancelled = true
    }
  }, [])

  const hasUnfinished = items.some(
    (item) => item.status === "pending" || item.status === "processing"
  )

  useEffect(() => {
    if (!hasUnfinished) return undefined

    let cancelled = false
    const timer = window.setTimeout(async () => {
      if (cancelled) return
      try {
        const nextItems = await fetchItems()
        if (!cancelled) {
          setItems(nextItems)
          setError(null)
        }
      } catch (err) {
        if (!cancelled) {
          setError(
            err instanceof Error ? err.message : "Failed to refresh items."
          )
        }
      }
    }, POLL_INTERVAL_MS)

    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [hasUnfinished, items])

  const addNote = useCallback(async (content: string, title?: string) => {
    const created = await ingestNote(content, title)
    setItems((prev) => [created, ...prev])
    return created
  }, [])

  const addUrl = useCallback(async (url: string, title?: string) => {
    const created = await ingestUrl(url, title)
    setItems((prev) => [created, ...prev])
    return created
  }, [])

  const removeItem = useCallback(async (id: string) => {
    await deleteItem(id)
    setItems((prev) => prev.filter((item) => item.id !== id))
  }, [])

  return { items, loading, error, refresh, addNote, addUrl, removeItem }
}
