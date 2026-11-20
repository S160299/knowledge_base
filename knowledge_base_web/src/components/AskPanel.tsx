import { useState, type FormEvent } from "react"

import { AnswerView } from "@/components/AnswerView"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import type { QueryResult } from "@/lib/api"

interface AskPanelProps {
  readyCount: number
  result: QueryResult | null
  lastQuestion: string
  asking: boolean
  error: string | null
  onAsk: (question: string) => Promise<void>
}

export function AskPanel({
  readyCount,
  result,
  lastQuestion,
  asking,
  error,
  onAsk,
}: AskPanelProps) {
  const [question, setQuestion] = useState("")
  const canAsk = !asking && question.trim() !== ""

  async function handleSubmit(event: FormEvent) {
    event.preventDefault()
    if (canAsk) {
      await onAsk(question.trim())
    }
  }

  return (
    <>
      <Card>
        <CardContent>
          <form
            className="space-y-4"
            onSubmit={handleSubmit}
            aria-label="Ask a question"
          >
            <div className="space-y-1.5">
              <Label htmlFor="question">Question</Label>
              <Input
                id="question"
                value={question}
                onChange={(event) => setQuestion(event.target.value)}
                placeholder={
                  readyCount > 0
                    ? "Ask something about what you saved"
                    : "Save a note or URL first to search"
                }
                maxLength={2000}
              />
            </div>
            <Button type="submit" disabled={!canAsk}>
              {asking ? "Searching…" : "Ask"}
            </Button>
          </form>
        </CardContent>
      </Card>

      {asking && (
        <p className="text-sm text-muted-foreground">
          Searching your saved content…
        </p>
      )}
      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      {result && !asking && (
        <AnswerView question={lastQuestion} result={result} />
      )}
    </>
  )
}
