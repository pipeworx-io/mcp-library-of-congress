interface McpToolDefinition {
  name: string;
  description: string;
  inputSchema: {
    type: 'object';
    properties: Record<string, unknown>;
    required?: string[];
  };
}

interface McpToolExport {
  tools: McpToolDefinition[];
  callTool: (name: string, args: Record<string, unknown>) => Promise<unknown>;
  meter?: { credits: number };
  cost?: Record<string, unknown>;
  provider?: string;
}

/**
 * Library of Congress (loc.gov) MCP — the world's largest library.
 * Keyless JSON API: append `?fo=json` to most pages.
 */


const BASE = 'https://www.loc.gov';
const UA = 'pipeworx/1.0 (+https://pipeworx.io)';

const VALID_FORMATS = ['photos', 'newspapers', 'maps', 'audio', 'books', 'manuscripts', 'film-and-videos'];

const tools: McpToolExport['tools'] = [
  {
    name: 'search',
    description:
      "Search the Library of Congress (loc.gov) — the world's largest library: digitized photographs, maps, newspapers, books, manuscripts, and audio across LoC's collections. Optionally scope to a single format. Keyless.",
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Search terms.' },
        format: {
          type: 'string',
          description:
            'Optional. Scope the search to one format: photos | newspapers | maps | audio | books | manuscripts | film-and-videos.',
        },
        limit: { type: 'number', description: 'Results per page (default 15, max 50).' },
        page: { type: 'number', description: 'Page number (default 1).' },
      },
      required: ['query'],
    },
  },
  {
    name: 'get_item',
    description:
      'Get full metadata for a single Library of Congress item (title, date, contributors, subjects, description, format, medium). Keyless.',
    inputSchema: {
      type: 'object',
      properties: {
        id: {
          type: 'string',
          description: 'A LoC item id like "2017659044", or a full loc.gov item URL.',
        },
      },
      required: ['id'],
    },
  },
];

async function locGet(url: string): Promise<unknown> {
  const res = await fetch(url, {
    headers: { Accept: 'application/json', 'User-Agent': UA },
  });
  const text = await res.text();
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return {
      error:
        'Library of Congress returned a non-JSON response (possibly rate-limited); try again',
    };
  }
  return data;
}

function reqStr(args: Record<string, unknown>, key: string): string {
  const v = args[key];
  if (typeof v !== 'string' || !v.trim()) throw new Error(`Required argument "${key}" is missing.`);
  return v.trim();
}

async function callTool(name: string, args: Record<string, unknown>): Promise<unknown> {
  try {
    switch (name) {
      case 'search': {
        const query = reqStr(args, 'query');
        let limit = typeof args.limit === 'number' ? args.limit : 15;
        if (!Number.isFinite(limit) || limit < 1) limit = 15;
        if (limit > 50) limit = 50;
        let page = typeof args.page === 'number' ? args.page : 1;
        if (!Number.isFinite(page) || page < 1) page = 1;

        const format =
          typeof args.format === 'string' && VALID_FORMATS.includes(args.format.trim())
            ? args.format.trim()
            : undefined;

        const base = format ? `${BASE}/${format}/` : `${BASE}/search/`;
        const url = `${base}?q=${encodeURIComponent(query)}&fo=json&c=${limit}&sp=${page}`;

        const data = (await locGet(url)) as Record<string, unknown>;
        if (data && typeof data === 'object' && 'error' in data) return data;

        const results = Array.isArray(data.results) ? (data.results as Record<string, unknown>[]) : [];
        const pagination = (data.pagination as Record<string, unknown> | undefined) ?? undefined;

        const items = results.map((r) => {
          const imageUrl = Array.isArray(r.image_url) ? (r.image_url as unknown[]) : undefined;
          return {
            id: r.id,
            title: r.title,
            date: r.date,
            format: r.original_format,
            url: r.url,
            image: imageUrl && imageUrl.length ? imageUrl[0] : undefined,
            subjects: r.subject,
          };
        });

        return {
          count: items.length,
          total: pagination ? pagination.total : undefined,
          items,
        };
      }

      case 'get_item': {
        const raw = reqStr(args, 'id');
        // Strip a URL down to its last non-empty path segment.
        const id = raw
          .replace(/[?#].*$/, '')
          .replace(/\/+$/, '')
          .split('/')
          .filter(Boolean)
          .pop();
        if (!id) return { error: 'item not found', id: raw };

        const url = `${BASE}/item/${encodeURIComponent(id)}/?fo=json`;
        const data = (await locGet(url)) as Record<string, unknown>;
        if (data && typeof data === 'object' && 'error' in data) return data;

        const item = data.item as Record<string, unknown> | undefined;
        if (!item || typeof item !== 'object') return { error: 'item not found', id };

        return {
          id: item.id,
          title: item.title,
          date: item.date,
          contributors: item.contributors,
          subjects: item.subjects,
          description: item.description,
          format: item.format,
          medium: item.medium,
          url: item.url,
        };
      }

      default:
        return { error: `Unknown tool: ${name}` };
    }
  } catch (err) {
    return { error: err instanceof Error ? err.message : String(err) };
  }
}

export default { tools, callTool, meter: { credits: 1 } } satisfies McpToolExport;
