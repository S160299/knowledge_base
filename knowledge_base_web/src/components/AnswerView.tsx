import type { CitationSource, QueryResult } from "@/lib/api"
import { ItemHeading } from "@/components/ItemHeading"
import { cn } from "@/lib/utils"

const CITATION = /(\[\d+(?:\s*,\s*\d+)*\])/g

/** Renders citation markers in the answer ("[1]", "[1, 4]") as links to matching source cards. */
function AnswerText({
  text,
  sourceCount,
}: {
  text: string
  sourceCount: number
}) {
  const parts = text.split(CITATION)
  return (
    <>
      {parts.map((part, index) => {
        if (index % 2 === 0) return <span key={index}>{part}</span>
        const numbers = part
          .slice(1, -1)
          .split(",")
          .map((value) => Number(value.trim()))
        return (
          <span key={index}>
            {numbers.map((number, numIndex) => (
              <span key={`${number}-${numIndex}`}>
                {numIndex > 0 && ", "}
                {number >= 1 && number <= sourceCount ? (
                  <a
                    href={`#source-${number}`}
                    className="font-semibold text-primary underline-offset-4 hover:underline"
                  >
                    [{number}]
                  </a>
                ) : (
                  `[${number}]`
                )}
              </span>
            ))}
          </span>
        )
      })}
    </>
  )
}

function SourceCard({ source }: { source: CitationSource }) {
  return (
    <li
      id={`source-${source.index}`}
      className="space-y-2 rounded-xl bg-card p-3 text-sm ring-1 ring-foreground/10 target:ring-2 target:ring-primary"
    >
      <div className="flex items-start gap-2">
        <span className="font-semibold">[{source.index}]</span>
        <ItemHeading
          sourceType={source.sourceType}
          title={source.title}
          url={source.sourceUrl}
        />
        <span
          className="shrink-0 text-xs text-muted-foreground"
          title="Cosine similarity between the question and this snippet"
        >
          match {source.score.toFixed(2)}
        </span>
      </div>
      <blockquote className="border-l-2 pl-3 whitespace-pre-wrap text-muted-foreground wrap-anywhere">
        {source.snippet}
      </blockquote>
    </li>
  )
}

export function AnswerView({
  question,
  result,
}: {
  question: string
  result: QueryResult
}) {
  const cited = result.sources.filter((source) => source.cited)
  const notCited = result.sources.filter((source) => !source.cited)

  return (
    <div className="space-y-4" aria-live="polite">
      <p className="text-sm text-muted-foreground">You asked: {question}</p>

      <p
        data-testid="answer"
        data-found={result.answerFound}
        className={cn(
          "rounded-xl border-l-4 bg-card px-4 py-3 whitespace-pre-wrap ring-1 ring-foreground/10 wrap-anywhere",
          result.answerFound
            ? "border-l-primary"
            : "border-l-muted-foreground/40 text-muted-foreground"
        )}
      >
        {result.answerFound ? (
          <AnswerText
            text={result.answer}
            sourceCount={result.sources.length}
          />
        ) : (
          result.answer
        )}
      </p>

      {cited.length > 0 && (
        <div className="space-y-2">
          <h3 className="text-sm font-medium">Sources</h3>
          <ul className="space-y-2">
            {cited.map((source) => (
              <SourceCard key={source.chunkId} source={source} />
            ))}
          </ul>
        </div>
      )}

      {notCited.length > 0 && (
        <details open={cited.length === 0}>
          <summary className="mb-2 cursor-pointer text-sm font-medium">
            {cited.length === 0
              ? "Snippets that were searched"
              : `${notCited.length} more retrieved, not cited`}
          </summary>
          <ul className="space-y-2">
            {notCited.map((source) => (
              <SourceCard key={source.chunkId} source={source} />
            ))}
          </ul>
        </details>
      )}
    </div>
  )
}
