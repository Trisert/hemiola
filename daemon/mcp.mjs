#!/usr/bin/env node
// Minimal stdio MCP server for Hemiola (newline-delimited JSON-RPC 2.0).
// Proxies tools to the warm daemon (auto-started on first call).
import readline from 'node:readline';
import { rpc, ensureDaemon } from './client.mjs';
import { guideFor } from '../lib/guide.mjs';

const TOOLS = [
  {
    name: 'session_list',
    description: 'List warm Strudel-Blood sessions.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'hemiola_guide',
    description: 'Read Hemiola guide topics before writing songs or using tools: start, scripting, mini, patterns, cli, daemon, mcp, troubleshooting, examples. Call with no topic for the topic list.',
    inputSchema: {
      type: 'object',
      properties: { topic: { type: 'string', description: 'guide topic (default: overview)' } },
      additionalProperties: false,
    },
  },
  {
    name: 'song_status',
    description: 'Show the current compiled song/session status (title, tempo, events, rev, snapshots).',
    inputSchema: { type: 'object', properties: { name: { type: 'string', description: 'session name (default: default)' } }, additionalProperties: false },
  },
  {
    name: 'song_source',
    description: 'Return the current PsychoScript source of a session.',
    inputSchema: { type: 'object', properties: { name: { type: 'string' } }, additionalProperties: false },
  },
  {
    name: 'song_reset',
    description: 'Reset a session to the bundled demo song.',
    inputSchema: { type: 'object', properties: { name: { type: 'string' } }, additionalProperties: false },
  },
  {
    name: 'song_script',
    description: 'Compile and run a PsychoScript + Strudel song script (must define title, tempo, durationSec, tracks). Failed compiles roll back: session state is unchanged and an error is returned.',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string' },
        source: { type: 'string', description: 'PsychoScript song source text' },
      },
      required: ['source'],
      additionalProperties: false,
    },
  },
  {
    name: 'song_events',
    description: 'Get compiled events of a session (summary or full JSON song).',
    inputSchema: {
      type: 'object',
      properties: { name: { type: 'string' }, format: { type: 'string', enum: ['summary', 'json'] } },
      additionalProperties: false,
    },
  },
  {
    name: 'song_render',
    description: 'Render the current session song through the Blood pkg/audio engine (48 kHz) to a WAV file and return stats.',
    inputSchema: {
      type: 'object',
      properties: { name: { type: 'string' }, out: { type: 'string', description: 'output WAV path' } },
      required: ['out'],
      additionalProperties: false,
    },
  },
  {
    name: 'song_snapshot_save',
    description: 'Save a snapshot (source + compiled song) of the current session.',
    inputSchema: {
      type: 'object',
      properties: { name: { type: 'string' }, label: { type: 'string' } },
      additionalProperties: false,
    },
  },
  {
    name: 'song_snapshot_list',
    description: 'List snapshots of a session.',
    inputSchema: { type: 'object', properties: { name: { type: 'string' } }, additionalProperties: false },
  },
  {
    name: 'song_snapshot_restore',
    description: 'Restore a snapshot by id or label.',
    inputSchema: {
      type: 'object',
      properties: { name: { type: 'string' }, id: { type: 'string' } },
      required: ['id'],
      additionalProperties: false,
    },
  },
];

function send(obj) {
  process.stdout.write(JSON.stringify(obj) + '\n');
}

async function callTool(name, args = {}) {
  const n = args.name;
  if (name === 'hemiola_guide') return { topic: args.topic || 'overview', guide: guideFor(args.topic) };
  if (name === 'session_list') return rpc('session.list', {});
  if (name === 'song_status') return rpc('session.status', { name: n });
  if (name === 'song_source') return rpc('session.source', { name: n });
  if (name === 'song_reset') return rpc('session.reset', { name: n });
  if (name === 'song_script') return rpc('session.script', { name: n, source: args.source });
  if (name === 'song_events') return rpc('session.events', { name: n, format: args.format || 'summary' });
  if (name === 'song_render') return rpc('session.render', { name: n, out: args.out });
  if (name === 'song_snapshot_save') return rpc('session.snapshot.save', { name: n, label: args.label });
  if (name === 'song_snapshot_list') return rpc('session.snapshot.list', { name: n });
  if (name === 'song_snapshot_restore') return rpc('session.snapshot.restore', { name: n, id: args.id });
  throw new Error('unknown tool: ' + name);
}

async function handleRequest(msg) {
  const { id, method, params = {} } = msg;
  if (method === 'initialize') {
    return {
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion: params.protocolVersion || '2024-11-05',
        capabilities: { tools: {} },
        serverInfo: { name: 'hemiola', version: '0.1.0' },
      },
    };
  }
  if (method === 'notifications/initialized' || method === 'notifications/cancelled') return null;
  if (method === 'ping') return { jsonrpc: '2.0', id, result: {} };
  if (method === 'tools/list') return { jsonrpc: '2.0', id, result: { tools: TOOLS } };
  if (method === 'tools/call') {
    const { name, arguments: args = {} } = params;
    try {
      const result = await callTool(name, args);
      return {
        jsonrpc: '2.0',
        id,
        result: { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] },
      };
    } catch (err) {
      const info = { error: err.message || String(err) };
      if (err.kind) info.kind = err.kind;
      if (err.location) info.location = err.location;
      if (err.rolledBack !== undefined) info.rolledBack = err.rolledBack;
      return {
        jsonrpc: '2.0',
        id,
        result: { content: [{ type: 'text', text: JSON.stringify(info, null, 2) }], isError: true },
      };
    }
  }
  if (id === undefined) return null;
  return { jsonrpc: '2.0', id, error: { code: -32601, message: 'Method not found: ' + method } };
}

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on('line', (line) => {
  if (!line.trim()) return;
  let msg;
  try { msg = JSON.parse(line); } catch { return; }
  Promise.resolve()
    .then(() => (msg.method === 'initialize' ? ensureDaemon().then(() => null).catch(() => null) : null))
    .then(() => handleRequest(msg))
    .then((resp) => { if (resp) send(resp); })
    .catch((err) => {
      if (msg && msg.id !== undefined) send({ jsonrpc: '2.0', id: msg.id, error: { code: -32603, message: String(err && err.message ? err.message : err) } });
    });
});
