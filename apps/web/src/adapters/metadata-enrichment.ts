export interface EnrichedBookPreview {
  source: 'openlibrary';
  title?: string;
  author?: string;
  description?: string;
  coverUrl?: string;
  publishYear?: number;
  subjects?: string[];
}

/**
 * Strips OpenLibrary raw markdown/punctuation artifacts such as trailing `--`
 * and unbalanced outer quotes around descriptions (VA-Q09).
 */
export function cleanOpenLibraryDescription(raw?: string): string | undefined {
  if (!raw) return undefined;
  let text = raw.replace(/\r\n/g, '\n').trim();
  // Strip trailing "--" or "---" attribution dashes often appended by OpenLibrary records
  text = text.replace(/\s*-{2,}\s*$/, '').trim();
  // Unwrap matching outer quotes when the description itself is wrapped in quotes
  if (
    text.length >= 2 &&
    ((text.startsWith('"') && text.endsWith('"')) ||
      (text.startsWith('“') && text.endsWith('”')))
  ) {
    text = text.slice(1, -1).trim();
  }
  return text || undefined;
}

/**
 * Live OpenLibrary metadata enrichment lookup (zero API key, graceful offline fallback).
 * Phase 2 extends this chain with Audnexus + Hardcover GraphQL via optional CF Worker edge cache.
 */
export async function lookupOpenLibraryMetadata(title: string, author?: string): Promise<EnrichedBookPreview | null> {
  const qTitle = title.trim();
  if (!qTitle) return null;
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return null;
  }

  const params = new URLSearchParams({ title: qTitle, limit: '1' });
  if (author && author !== 'Local Audiobook' && author !== 'Unknown author') {
    params.set('author', author.trim());
  }

  const res = await fetch(`https://openlibrary.org/search.json?${params.toString()}`, {
    signal: AbortSignal.timeout(7000)
  });
  if (!res.ok) return null;
  const data = (await res.json()) as {
    docs?: Array<{
      key?: string;
      title?: string;
      author_name?: string[];
      cover_i?: number;
      first_publish_year?: number;
      subject?: string[];
    }>;
  };
  const doc = data.docs?.[0];
  if (!doc) return null;

  let description: string | undefined;
  if (doc.key && /^\/works\/OL[A-Z0-9]+W?$/i.test(doc.key)) {
    try {
      const workRes = await fetch(`https://openlibrary.org${doc.key}.json`, {
        signal: AbortSignal.timeout(5000)
      });
      if (workRes.ok) {
        const work = (await workRes.json()) as { description?: string | { value?: string } };
        if (typeof work.description === 'string') description = work.description;
        else if (work.description?.value) description = work.description.value;
      }
    } catch {
      // Optional description fetch
    }
  }

  return {
    source: 'openlibrary',
    title: doc.title,
    author: doc.author_name?.[0],
    description: cleanOpenLibraryDescription(description),
    coverUrl: doc.cover_i ? `https://covers.openlibrary.org/b/id/${doc.cover_i}-L.jpg` : undefined,
    publishYear: doc.first_publish_year,
    subjects: doc.subject?.slice(0, 6)
  };
}
