import { useCallback, useState } from "react"
import { queryInbox, type QueryResult } from "@/lib/api"

export function useAsk() {
  const [result, setResult] = useState<QueryResult | null>(null)
  const [lastQuestion, setLastQuestion] = useState("")
  const [asking, setAsking] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const ask = useCallback(async (question: string) => {
    const trimmed = question.trim()
    if (!trimmed) return

    setAsking(true)
    setError(null)
    setLastQuestion(trimmed)

    try {
      const data = await queryInbox(trimmed)
      setResult(data)
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to query knowledge inbox."
      )
    } finally {
      setAsking(false)
    }
  }, [])

  const clear = useCallback(() => {
    setResult(null)
    setError(null)
    setLastQuestion("")
  }, [])

  return { result, lastQuestion, asking, error, ask, clear }
}
