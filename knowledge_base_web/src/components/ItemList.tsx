import { useState } from "react"
import { Trash2 } from "lucide-react"

import { ItemHeading } from "@/components/ItemHeading"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import type { ItemStatus, ItemSummary } from "@/lib/api"

interface ItemListProps {
  items: ItemSummary[]
  loading: boolean
  error: string | null
  onRetry: () => void
  onDelete: (id: string) => Promise<void>
}

const STATUS: Record<
  ItemStatus,
  { label: string; variant: "default" | "secondary" | "destructive" }
> = {
  pending: { label: "Queued", variant: "secondary" },
  processing: { label: "Processing…", variant: "secondary" },
  complete: { label: "Ready", variant: "default" },
  failed: { label: "Failed", variant: "destructive" },
}

function formatDate(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  return date.toLocaleString(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  })
}

export function ItemList({
  items,
  loading,
  error,
  onRetry,
  onDelete,
}: ItemListProps) {
  const [deletingId, setDeletingId] = useState<string | null>(null)
  const [deleteError, setDeleteError] = useState<string | null>(null)

  async function handleDelete(id: string) {
    setDeletingId(id)
    setDeleteError(null)
    try {
      await onDelete(id)
    } catch (err) {
      setDeleteError(
        err instanceof Error ? err.message : "Failed to delete item."
      )
    } finally {
      setDeletingId(null)
    }
  }

  if (loading) {
    return <p className="text-sm text-muted-foreground">Loading saved items…</p>
  }

  const activeError = error || deleteError

  return (
    <>
      {activeError && (
        <Alert variant="destructive">
          <AlertDescription className="flex items-center justify-between gap-2">
            {activeError}
            {error && (
              <Button type="button" variant="outline" size="sm" onClick={onRetry}>
                Try again
              </Button>
            )}
          </AlertDescription>
        </Alert>
      )}

      {items.length === 0 && !error ? (
        <p className="text-sm text-muted-foreground">
          Nothing saved yet. Add a note or a URL above.
        </p>
      ) : (
        <ul className="space-y-2">
          {items.map((item) => {
            const status = STATUS[item.status]
            const preview = item.raw_content.trim()
            return (
              <li
                key={item.id}
                className="space-y-1.5 rounded-xl bg-card p-3 text-sm ring-1 ring-foreground/10"
              >
                <div className="flex items-start gap-2">
                  <ItemHeading
                    sourceType={item.source_type}
                    title={item.title}
                    url={item.source_url}
                  />
                  <Badge variant={status.variant}>{status.label}</Badge>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-xs"
                    aria-label={`Delete ${item.title}`}
                    disabled={deletingId === item.id}
                    onClick={() => void handleDelete(item.id)}
                  >
                    <Trash2 className="text-muted-foreground hover:text-destructive" />
                  </Button>
                </div>

                {item.status === "failed" && item.error_message ? (
                  <p className="text-destructive">{item.error_message}</p>
                ) : (
                  preview && (
                    <p className="line-clamp-3 text-muted-foreground wrap-anywhere">
                      {preview}
                    </p>
                  )
                )}

                <p className="text-xs text-muted-foreground">
                  Saved {formatDate(item.created_at)}
                  {item.status === "complete" &&
                    ` · ${item.chunk_count} ${item.chunk_count === 1 ? "chunk" : "chunks"} indexed`}
                </p>
              </li>
            )
          })}
        </ul>
      )}
    </>
  )
}
