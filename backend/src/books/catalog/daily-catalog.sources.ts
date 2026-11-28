import { BookKind } from '../../common/enums/book-kind.enum.js';

export interface CatalogCandidate {
  externalId: string;
  title: string;
  author: string;
  description: string;
  epubUrl: string;
  coverUrl: string | null;
  license: string;
  publisher: string | null;
  kind: BookKind;
  language: string;
}

type GutendexBook = {
  id: number;
  title?: string;
  authors?: Array<{ name?: string }>;
  subjects?: string[];
  bookshelves?: string[];
  languages?: string[];
  formats?: Record<string, string>;
};

type GutendexResponse = {
  results?: GutendexBook[];
  next?: string | null;
};

const GUTENDEX_BASE = 'https://gutendex.com/books';

const TECH_SUBJECT_RE =
  /\b(computer|programming|mathematics|algebra|calculus|physics|engineering|science|technology|astronomy|chemistry|biology|logic)\b/i;
const LANGUAGE_SUBJECT_RE =
  /\b(portuguese|portugu[eê]s|idiomas?|languages?|grammar|gram[aá]tica|linguistics|ling[uü][ií]stica|esol|english as a second language|philology|filolog[ií]a|translation|dictionary|diccionario)\b/i;
const PHILOSOPHY_SUBJECT_RE =
  /\b(philosophy|ethics|stoic|metaphysics|essays|history|political|sociology|psychology|religion)\b/i;

export function inferBookKindFromSubjects(subjects: string[], language?: string): BookKind {
  const joined = subjects.join(' ');
  if (language?.toLowerCase() === 'pt' || LANGUAGE_SUBJECT_RE.test(joined)) {
    return BookKind.LETRAS;
  }
  if (TECH_SUBJECT_RE.test(joined)) return BookKind.TECNICO;
  if (PHILOSOPHY_SUBJECT_RE.test(joined)) return BookKind.FILOSOFIA;
  return BookKind.NO_TECNICO;
}

export function normalizeBookKey(title: string, author: string): string {
  const norm = (s: string) =>
    s
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();
  return `${norm(title)}::${norm(author)}`;
}

function formatAuthorName(raw: string | undefined): string {
  const trimmed = raw?.trim();
  if (!trimmed) return 'Autor desconocido';
  // Gutendex often formats "Last, First"; flip to "First Last".
  const parts = trimmed.split(',').map((p) => p.trim()).filter(Boolean);
  if (parts.length === 2) {
    return `${parts[1]} ${parts[0]}`;
  }
  return trimmed;
}

function pickEpubUrl(formats: Record<string, string> | undefined): string | null {
  if (!formats) return null;
  for (const [mime, url] of Object.entries(formats)) {
    if (mime.startsWith('application/epub+zip') && typeof url === 'string' && url.startsWith('https://')) {
      return url;
    }
  }
  return null;
}

/**
 * Fetches Public Domain EPUB candidates from Gutendex (Project Gutenberg),
 * rotating languages (`es`, `en`, `pt`) and start page by day-of-year so each
 * daily run discovers fresh titles.
 */
export async function fetchGutendexCandidates(options: {
  languages?: string[];
  startPage?: number;
  maxPages?: number;
  fetchImpl?: typeof fetch;
} = {}): Promise<CatalogCandidate[]> {
  const fetchFn = options.fetchImpl ?? globalThis.fetch;
  const languages = options.languages?.length ? options.languages : ['es', 'en', 'pt'];
  const dayOfYear = Math.floor(
    (Date.now() - new Date(new Date().getUTCFullYear(), 0, 0).getTime()) / 86_400_000,
  );
  const startPage = options.startPage ?? ((dayOfYear % 10) + 1);
  const maxPages = options.maxPages ?? 3;

  const candidates: CatalogCandidate[] = [];
  const seenIds = new Set<number>();

  for (let p = 0; p < maxPages; p += 1) {
    const page = startPage + p;
    const url = `${GUTENDEX_BASE}?languages=${encodeURIComponent(languages.join(','))}&mime_type=${encodeURIComponent('application/epub+zip')}&page=${page}`;
    let res: Response;
    try {
      res = await fetchFn(url, {
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(15_000),
      });
    } catch {
      break;
    }
    if (!res.ok) break;
    const data = (await res.json()) as GutendexResponse;
    const results = Array.isArray(data.results) ? data.results : [];
    if (results.length === 0) break;

    for (const item of results) {
      if (seenIds.has(item.id)) continue;
      seenIds.add(item.id);
      const title = item.title?.trim();
      const epubUrl = pickEpubUrl(item.formats);
      if (!title || !epubUrl) continue;

      const author = formatAuthorName(item.authors?.[0]?.name);
      const subjects = [...(item.subjects ?? []), ...(item.bookshelves ?? [])];
      const lang = item.languages?.[0] ?? 'es';
      const coverUrl =
        typeof item.formats?.['image/jpeg'] === 'string' &&
        item.formats['image/jpeg'].startsWith('https://')
          ? item.formats['image/jpeg']
          : null;

      candidates.push({
        externalId: `gutendex:${item.id}`,
        title: title.slice(0, 240),
        author: author.slice(0, 160),
        description: `Edición de dominio público (Project Gutenberg #${item.id}, idioma ${lang.toUpperCase()}).`,
        epubUrl,
        coverUrl,
        license: 'Public Domain',
        publisher: 'Project Gutenberg',
        kind: inferBookKindFromSubjects(subjects, lang),
        language: lang,
      });
    }
  }

  return candidates;
}
