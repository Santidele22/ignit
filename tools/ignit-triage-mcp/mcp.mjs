/**
 * Pure JSON-RPC 2.0 MCP protocol handler for `ignit-triage`.
 */

const SERVER_INFO = {
  name: 'ignit-triage',
  version: '0.1.0',
};

const SUPPORTED_PROTOCOL_VERSION = '2024-11-05';

export const TOOLS = [
  {
    name: 'list_format_reports',
    description:
      'List Vigilia reader format/layout error reports (defaults to open). Includes grouped counts by reason and book to spot repeated issues.',
    inputSchema: {
      type: 'object',
      properties: {
        status: {
          type: 'string',
          enum: ['open', 'in_progress', 'fixed', 'wontfix', 'all'],
          default: 'open',
        },
        reason: {
          type: 'string',
          enum: ['broken_layout', 'split_code', 'ocr_noise', 'bad_heading', 'missing_content', 'other'],
        },
        bookId: { type: 'integer', minimum: 1 },
        page: { type: 'integer', minimum: 1, default: 1 },
        pageSize: { type: 'integer', minimum: 1, maximum: 100, default: 20 },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'get_report_screenshot',
    description:
      'Fetch the screenshot attached to a format report so you can visually inspect aesthetic or layout issues.',
    inputSchema: {
      type: 'object',
      required: ['reportId'],
      properties: {
        reportId: { type: 'integer', minimum: 1 },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'get_book_chunks',
    description:
      'Inspect extracted reading.json chunks for a book (filter by page or text query) to diagnose extraction or layout bugs.',
    inputSchema: {
      type: 'object',
      required: ['bookId'],
      properties: {
        bookId: { type: 'integer', minimum: 1 },
        page: { type: 'integer', minimum: 1 },
        q: { type: 'string' },
        offset: { type: 'integer', minimum: 0 },
        limit: { type: 'integer', minimum: 1, maximum: 150 },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'run_format_audit',
    description:
      'Run the deterministic quality auditor on one book (bookId) or the latest books (limit up to 50, optionally including pending-review books).',
    inputSchema: {
      type: 'object',
      properties: {
        bookId: { type: 'integer', minimum: 1 },
        limit: { type: 'integer', minimum: 1, maximum: 50 },
        includePending: { type: 'boolean' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'get_quality_telemetry',
    description:
      'Get catalog quality KPIs (meanQualityScore, books>=98%, Canary Hit Rate), priority queues, pattern clusters, and Before->After audit deltas.',
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: 'record_canary_scan',
    description:
      'Record a Canary Deep-Scan sampling result on a 100%-scored or unread book to track Canary Hit Rate.',
    inputSchema: {
      type: 'object',
      required: ['bookId', 'sampledPages', 'defectsFound'],
      properties: {
        bookId: { type: 'integer', minimum: 1 },
        sampledPages: { type: 'integer', minimum: 1, maximum: 100 },
        defectsFound: { type: 'integer', minimum: 0, maximum: 100 },
        notes: { type: 'string' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'reextract_book',
    description:
      'Re-extract a book with the latest deterministic extractor rules, re-audit it, and auto-resolve fixed reports.',
    inputSchema: {
      type: 'object',
      required: ['bookId'],
      properties: {
        bookId: { type: 'integer', minimum: 1 },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'patch_book_chunks',
    description:
      'Apply manual structural patches (reclassify, drop, merge, set_diagram, set_table, repair_text) to a book reading document (persists to IGB1 when applicable).',
    inputSchema: {
      type: 'object',
      required: ['bookId', 'patches'],
      properties: {
        bookId: { type: 'integer', minimum: 1 },
        patches: {
          type: 'array',
          minItems: 1,
          items: {
            type: 'object',
            required: ['op', 'id'],
            properties: {
              op: {
                type: 'string',
                enum: ['reclassify', 'drop', 'merge', 'set_diagram', 'set_table', 'repair_text'],
              },
              id: { type: 'string' },
              type: {
                type: 'string',
                enum: [
                  'para',
                  'heading',
                  'quote',
                  'list',
                  'code',
                  'caption',
                  'table',
                  'diagram',
                  'footnote',
                  'dialogue',
                  'verse',
                  'toc',
                  'dedication',
                  'meta',
                ],
              },
              level: { type: 'integer', enum: [1, 2, 3] },
              reason: { type: 'string' },
              text: { type: 'string' },
              diagram: { type: 'object' },
              headers: { type: 'array', items: { type: 'string' } },
              rows: { type: 'array', items: { type: 'array', items: { type: 'string' } } },
            },
          },
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'update_format_report',
    description: 'Update the triage status and optional resolutionNote of a format report.',
    inputSchema: {
      type: 'object',
      required: ['reportId', 'status'],
      properties: {
        reportId: { type: 'integer', minimum: 1 },
        status: { type: 'string', enum: ['open', 'in_progress', 'fixed', 'wontfix'] },
        resolutionNote: { type: 'string' },
      },
      additionalProperties: false,
    },
  },
];

function summarizeReports(page) {
  const items = Array.isArray(page?.items) ? page.items : [];
  const byReason = {};
  const byBook = {};
  for (const item of items) {
    const reason = item.reason ?? 'unknown';
    byReason[reason] = (byReason[reason] ?? 0) + (item.reportCount ?? 1);
    const bookKey = `${item.bookId}:${item.bookTitle ?? 'Sin título'}`;
    byBook[bookKey] = (byBook[bookKey] ?? 0) + 1;
  }
  return { byReason, byBook };
}

function jsonTextResult(data) {
  return {
    content: [{ type: 'text', text: JSON.stringify(data, null, 2) }],
  };
}

export function createMcpHandler(client) {
  async function callTool(name, args = {}) {
    switch (name) {
      case 'list_format_reports': {
        const page = await client.listFormatReports(args);
        return jsonTextResult({
          ...page,
          summary: summarizeReports(page),
        });
      }
      case 'get_report_screenshot': {
        const shot = await client.getReportScreenshot(args.reportId);
        return {
          content: [
            {
              type: 'text',
              text: `Screenshot for report #${args.reportId} (${shot.mimeType}, ${shot.bytes} bytes)`,
            },
            {
              type: 'image',
              data: shot.base64,
              mimeType: shot.mimeType,
            },
          ],
        };
      }
      case 'get_book_chunks':
        return jsonTextResult(await client.getBookChunks(args));
      case 'run_format_audit':
        return jsonTextResult(await client.runFormatAudit(args));
      case 'get_quality_telemetry':
        return jsonTextResult(await client.getQualityTelemetry());
      case 'record_canary_scan':
        return jsonTextResult(await client.recordCanaryScan(args));
      case 'reextract_book':
        return jsonTextResult(await client.reextractBook(args.bookId));
      case 'patch_book_chunks':
        return jsonTextResult(await client.patchBookChunks(args));
      case 'update_format_report':
        return jsonTextResult(await client.updateFormatReport(args));
      default:
        return {
          isError: true,
          content: [{ type: 'text', text: `Unknown tool: ${name}` }],
        };
    }
  }

  return async function handleMessage(msg) {
    if (!msg || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') {
      return {
        jsonrpc: '2.0',
        id: msg?.id ?? null,
        error: { code: -32600, message: 'Invalid JSON-RPC request' },
      };
    }

    const isNotification = msg.id === undefined;

    if (msg.method === 'notifications/initialized' || msg.method === 'notifications/cancelled') {
      return null;
    }

    if (msg.method === 'initialize') {
      return {
        jsonrpc: '2.0',
        id: msg.id,
        result: {
          protocolVersion: SUPPORTED_PROTOCOL_VERSION,
          capabilities: { tools: {} },
          serverInfo: SERVER_INFO,
        },
      };
    }

    if (msg.method === 'ping') {
      return isNotification ? null : { jsonrpc: '2.0', id: msg.id, result: {} };
    }

    if (msg.method === 'tools/list') {
      return {
        jsonrpc: '2.0',
        id: msg.id,
        result: { tools: TOOLS },
      };
    }

    if (msg.method === 'tools/call') {
      const toolName = msg.params?.name;
      const toolArgs = msg.params?.arguments ?? {};
      try {
        const result = await callTool(toolName, toolArgs);
        return { jsonrpc: '2.0', id: msg.id, result };
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        return {
          jsonrpc: '2.0',
          id: msg.id,
          result: {
            isError: true,
            content: [{ type: 'text', text: message }],
          },
        };
      }
    }

    if (isNotification) return null;

    return {
      jsonrpc: '2.0',
      id: msg.id,
      error: { code: -32601, message: `Method not found: ${msg.method}` },
    };
  };
}
