import { AskPanel } from "@/components/AskPanel"
import { IngestForm } from "@/components/IngestForm"
import { ItemList } from "@/components/ItemList"
import { Badge } from "@/components/ui/badge"
import { useAsk } from "@/hooks/useAsk"
import { useInbox } from "@/hooks/useInbox"

function App() {
  const { items, loading, error, refresh, addNote, addUrl, removeItem } =
    useInbox()
  const { result, lastQuestion, asking, error: askError, ask } = useAsk()

  const readyItems = items.filter((item) => item.status === "complete")
  const readyCount = readyItems.length
  const indexingCount = items.filter(
    (item) => item.status === "pending" || item.status === "processing"
  ).length
  const totalChunks = readyItems.reduce((sum, item) => sum + item.chunk_count, 0)

  return (
    <div className="mx-auto max-w-6xl px-4 py-8">
      <header className="mb-8 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">
            Knowledge Inbox
          </h1>
          <p className="text-muted-foreground">
            Save notes and web pages, then ask questions about them.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="outline">
            {readyCount} indexed
          </Badge>
          <Badge variant="outline">
            {totalChunks} {totalChunks === 1 ? "chunk" : "chunks"}
          </Badge>
          <Badge variant="outline">
            {totalChunks} {totalChunks === 1 ? "embedding" : "embeddings"}
          </Badge>
          {indexingCount > 0 && (
            <Badge variant="secondary">{indexingCount} indexing…</Badge>
          )}
          <span className="hidden pl-2 text-xs text-muted-foreground sm:inline">
            Press{" "}
            <kbd className="rounded border border-border px-1.5 py-0.5 font-mono text-[11px]">
              d
            </kbd>{" "}
            to toggle dark mode
          </span>
        </div>
      </header>

      <main className="grid items-start gap-8 lg:grid-cols-2">
        <section aria-labelledby="inbox-heading" className="min-w-0 space-y-4">
          <h2 id="inbox-heading" className="text-lg font-semibold">
            Inbox
          </h2>
          <IngestForm onAddNote={addNote} onAddUrl={addUrl} />
          <h3 className="pt-2 text-sm font-medium">
            Saved items{items.length > 0 && ` (${items.length})`}
          </h3>
          <ItemList
            items={items}
            loading={loading}
            error={error}
            onRetry={() => void refresh()}
            onDelete={removeItem}
          />
        </section>

        <section aria-labelledby="ask-heading" className="min-w-0 space-y-4">
          <h2 id="ask-heading" className="text-lg font-semibold">
            Ask
          </h2>
          <AskPanel
            readyCount={readyCount}
            result={result}
            lastQuestion={lastQuestion}
            asking={asking}
            error={askError}
            onAsk={ask}
          />
        </section>
      </main>
    </div>
  )
}

export default App
