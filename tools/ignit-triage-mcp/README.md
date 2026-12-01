# ignit-triage-mcp

Zero-dependency stdio MCP server scoped exclusively to Ignit's `/admin/format-reports/*` triage surface.

## Environment variables

- `IGNIT_API_URL`: Base URL of the Ignit backend (e.g. `http://localhost:3000` or your Render production URL).
- `IGNIT_TRIAGE_TOKEN`: Scoped Bearer token (minimum 16 characters) matching `IGNIT_TRIAGE_TOKEN` on the backend.

Generate a strong token:

```bash
openssl rand -hex 32
```

## Security scope

`IGNIT_TRIAGE_TOKEN` authenticates as `system:triage-mcp` with role `triage` (never `admin`) and is only accepted on `FormatReportsAdminController` (`/admin/format-reports/*`). All other admin and user routes reject it with `401`.

## Tests

```bash
node --test tools/ignit-triage-mcp/mcp.test.mjs
```
