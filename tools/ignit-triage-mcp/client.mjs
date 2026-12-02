/**
 * Scoped HTTP client for Ignit's `/admin/format-reports` triage surface.
 * Authenticates exclusively with `Authorization: Bearer <IGNIT_TRIAGE_TOKEN>`.
 */

function assertPositiveInt(value, name) {
  if (!Number.isInteger(value) || value < 1) {
    throw new Error(`${name} must be a positive integer`);
  }
}

export function createTriageClient({ apiUrl, token, fetchImpl = globalThis.fetch } = {}) {
  const baseUrl = (apiUrl ?? process.env.IGNIT_API_URL ?? 'http://localhost:3000')
    .trim()
    .replace(/\/+$/, '');
  const resolvedToken = (token ?? process.env.IGNIT_TRIAGE_TOKEN ?? '').trim();

  function requireToken() {
    if (!resolvedToken) {
      throw new Error(
        'IGNIT_TRIAGE_TOKEN is not configured. Set IGNIT_TRIAGE_TOKEN in the MCP server env.',
      );
    }
    return resolvedToken;
  }

  async function request(path, { method = 'GET', body, binary = false } = {}) {
    const bearer = requireToken();
    const headers = {
      Authorization: `Bearer ${bearer}`,
      Accept: binary ? '*/*' : 'application/json',
    };
    let payload;
    if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
      payload = JSON.stringify(body);
    }

    const res = await fetchImpl(`${baseUrl}${path}`, {
      method,
      headers,
      body: payload,
    });

    if (!res.ok) {
      let detail = '';
      try {
        const text = await res.text();
        if (text) detail = `: ${text.slice(0, 300)}`;
      } catch {
        // ignore body read error
      }
      throw new Error(`Ignit API ${method} ${path} failed (${res.status})${detail}`);
    }

    if (binary) {
      const arrayBuffer = await res.arrayBuffer();
      const buffer = Buffer.from(arrayBuffer);
      const mimeType = (res.headers.get('content-type') || 'image/png').split(';')[0].trim();
      return {
        base64: buffer.toString('base64'),
        mimeType,
        bytes: buffer.length,
      };
    }

    return res.json();
  }

  return {
    listFormatReports({ status = 'open', reason, bookId, page = 1, pageSize = 20 } = {}) {
      const params = new URLSearchParams();
      if (status) params.set('status', String(status));
      if (reason) params.set('reason', String(reason));
      if (bookId !== undefined) {
        assertPositiveInt(bookId, 'bookId');
        params.set('bookId', String(bookId));
      }
      if (page !== undefined) {
        assertPositiveInt(page, 'page');
        params.set('page', String(page));
      }
      if (pageSize !== undefined) {
        assertPositiveInt(pageSize, 'pageSize');
        params.set('pageSize', String(Math.min(pageSize, 100)));
      }
      const qs = params.toString();
      return request(`/admin/format-reports${qs ? `?${qs}` : ''}`);
    },

    getReportScreenshot(reportId) {
      assertPositiveInt(reportId, 'reportId');
      return request(`/admin/format-reports/${reportId}/screenshot`, { binary: true });
    },

    getBookChunks({ bookId, page, q, offset, limit } = {}) {
      assertPositiveInt(bookId, 'bookId');
      const params = new URLSearchParams();
      if (page !== undefined) {
        assertPositiveInt(page, 'page');
        params.set('page', String(page));
      }
      if (typeof q === 'string' && q.trim()) params.set('q', q.trim());
      if (offset !== undefined) params.set('offset', String(Math.max(0, Math.trunc(offset))));
      if (limit !== undefined) params.set('limit', String(Math.min(150, Math.max(1, Math.trunc(limit)))));
      const qs = params.toString();
      return request(`/admin/format-reports/books/${bookId}/chunks${qs ? `?${qs}` : ''}`);
    },

    runFormatAudit({ bookId, limit, includePending } = {}) {
      const body = {};
      if (bookId !== undefined) {
        assertPositiveInt(bookId, 'bookId');
        body.bookId = bookId;
      }
      if (limit !== undefined) {
        assertPositiveInt(limit, 'limit');
        body.limit = Math.min(limit, 50);
      }
      if (includePending !== undefined) {
        body.includePending = Boolean(includePending);
      }
      return request('/admin/format-reports/audit', { method: 'POST', body });
    },

    getQualityTelemetry() {
      return request('/admin/format-reports/telemetry');
    },

    recordCanaryScan({ bookId, sampledPages, defectsFound, notes } = {}) {
      assertPositiveInt(bookId, 'bookId');
      assertPositiveInt(sampledPages, 'sampledPages');
      const body = {
        bookId,
        sampledPages,
        defectsFound: Math.max(0, Math.trunc(defectsFound ?? 0)),
      };
      if (typeof notes === 'string' && notes.trim()) body.notes = notes.trim();
      return request('/admin/format-reports/canary', { method: 'POST', body });
    },

    reextractBook(bookId) {
      assertPositiveInt(bookId, 'bookId');
      return request(`/admin/format-reports/books/${bookId}/reextract`, {
        method: 'POST',
        body: {},
      });
    },

    patchBookChunks({ bookId, patches } = {}) {
      assertPositiveInt(bookId, 'bookId');
      if (!Array.isArray(patches) || patches.length === 0) {
        throw new Error('patches must be a non-empty array');
      }
      return request(`/admin/format-reports/books/${bookId}/chunks`, {
        method: 'PATCH',
        body: { patches },
      });
    },

    updateFormatReport({ reportId, status, resolutionNote } = {}) {
      assertPositiveInt(reportId, 'reportId');
      const body = { status };
      if (resolutionNote !== undefined) body.resolutionNote = resolutionNote;
      return request(`/admin/format-reports/${reportId}`, { method: 'PATCH', body });
    },
  };
}
