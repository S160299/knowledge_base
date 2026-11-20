import { useState, type FormEvent } from "react"

import { Alert, AlertDescription } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Textarea } from "@/components/ui/textarea"
import type { ItemSummary, SourceType } from "@/lib/api"

interface IngestFormProps {
  onAddNote: (content: string, title?: string) => Promise<ItemSummary>
  onAddUrl: (url: string, title?: string) => Promise<ItemSummary>
}

export function IngestForm({ onAddNote, onAddUrl }: IngestFormProps) {
  const [mode, setMode] = useState<SourceType>("note")
  const [title, setTitle] = useState("")
  const [content, setContent] = useState("")
  const [url, setUrl] = useState("")
  const [isSaving, setIsSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const canSubmit =
    !isSaving && (mode === "note" ? content.trim() !== "" : url.trim() !== "")

  async function handleSubmit(event: FormEvent) {
    event.preventDefault()
    if (!canSubmit) return
    setIsSaving(true)
    setError(null)

    try {
      if (mode === "note") {
        await onAddNote(content, title.trim() || undefined)
        setTitle("")
        setContent("")
      } else {
        await onAddUrl(url)
        setUrl("")
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save item.")
    } finally {
      setIsSaving(false)
    }
  }

  function switchMode(next: string) {
    setMode(next as SourceType)
    setError(null)
  }

  return (
    <Card>
      <CardContent>
        <form
          className="space-y-4"
          onSubmit={handleSubmit}
          aria-label="Add to inbox"
        >
          <Tabs value={mode} onValueChange={switchMode}>
            <TabsList>
              <TabsTrigger value="note">Note</TabsTrigger>
              <TabsTrigger value="url">URL</TabsTrigger>
            </TabsList>

            <TabsContent value="note" className="space-y-4 pt-2">
              <div className="space-y-1.5">
                <Label htmlFor="note-title">Title (optional)</Label>
                <Input
                  id="note-title"
                  value={title}
                  onChange={(event) => setTitle(event.target.value)}
                  maxLength={200}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="note-content">Note text</Label>
                <Textarea
                  id="note-content"
                  value={content}
                  onChange={(event) => setContent(event.target.value)}
                  rows={5}
                  placeholder="Write or paste some text to remember"
                />
              </div>
            </TabsContent>

            <TabsContent value="url" className="space-y-1.5 pt-2">
              <Label htmlFor="page-url">Page address</Label>
              <Input
                id="page-url"
                type="url"
                value={url}
                onChange={(event) => setUrl(event.target.value)}
                placeholder="https://example.com/article"
              />
              <p className="text-xs text-muted-foreground">
                The server downloads the page and saves its readable text.
              </p>
            </TabsContent>
          </Tabs>

          {error && (
            <Alert variant="destructive">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}

          <Button type="submit" disabled={!canSubmit}>
            {isSaving ? "Saving…" : mode === "note" ? "Save note" : "Save URL"}
          </Button>
        </form>
      </CardContent>
    </Card>
  )
}
