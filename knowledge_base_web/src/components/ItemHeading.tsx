import type { SourceType } from "@/lib/api"
import { Badge } from "@/components/ui/badge"

interface Props {
  sourceType: SourceType
  title: string | null
  url: string | null
}

/** The badge and title of a saved item. Links to the page when the item came from a URL. */
export function ItemHeading({ sourceType, title, url }: Props) {
  const label = title || url || "Untitled"
  return (
    <>
      <Badge variant="outline">{sourceType === "url" ? "URL" : "Note"}</Badge>
      <span className="min-w-0 flex-1 font-medium wrap-anywhere">
        {url ? (
          <a
            href={url}
            target="_blank"
            rel="noreferrer"
            className="underline underline-offset-4 hover:text-primary"
          >
            {label}
          </a>
        ) : (
          label
        )}
      </span>
    </>
  )
}
