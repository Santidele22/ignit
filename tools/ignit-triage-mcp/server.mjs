#!/usr/bin/env node
import { createInterface } from 'node:readline';
import { createTriageClient } from './client.mjs';
import { createMcpHandler } from './mcp.mjs';

const client = createTriageClient({
  apiUrl: process.env.IGNIT_API_URL,
  token: process.env.IGNIT_TRIAGE_TOKEN,
});
const handleMessage = createMcpHandler(client);

const rl = createInterface({
  input: process.stdin,
  crlfDelay: Infinity,
});

rl.on('line', async (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;

  let parsed;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    process.stdout.write(
      `${JSON.stringify({
        jsonrpc: '2.0',
        id: null,
        error: { code: -32700, message: 'Parse error' },
      })}\n`,
    );
    return;
  }

  try {
    const response = await handleMessage(parsed);
    if (response !== null) {
      process.stdout.write(`${JSON.stringify(response)}\n`);
    }
  } catch (err) {
    process.stderr.write(`[ignit-triage-mcp] unexpected error: ${String(err)}\n`);
  }
});
