// Optional JS measurement tool, run with js-tiktoken@1.0.21 available locally.
// Calls read-only tools for existing sessions. No source or event data is printed.
import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
import {Tiktoken} from 'js-tiktoken/lite';
import ranks from 'js-tiktoken/ranks/o200k_base';

const sessions = process.argv.slice(2);
if (!sessions.length) throw Error('Usage: node payloads.mjs session-name ...');
const tokenizer = new Tiktoken(ranks);
const tokens = s => tokenizer.encode(s, [], []).length;
const compact = v => tokens(JSON.stringify(v));
const child = spawn(process.env.HEM_BIN ?? 'hem', ['mcp'], {stdio:['pipe','pipe','inherit']});
const lines = createInterface({input:child.stdout})[Symbol.asyncIterator]();
let id = 0;
async function call(method, params) {
  child.stdin.write(JSON.stringify({jsonrpc:'2.0', id:++id, method, params})+'\n');
  for (;;) {
    const {value, done} = await lines.next();
    if (done) throw Error('MCP terminated');
    const reply = JSON.parse(value);
    if (reply.id !== id) continue;
    if (reply.error || reply.result.isError) throw Error('MCP request failed: '+(params.name ?? method));
    return reply.result;
  }
}
try {
  await call('initialize',{protocolVersion:'2024-11-05',capabilities:{},clientInfo:{name:'payloads',version:'1'}});
  child.stdin.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n');
  for (const name of sessions) {
    for (const [tool,args] of [['song_status',{name}],['song_source',{name}],['song_events',{name,format:'summary'}],['song_events',{name,format:'json'}],['instrument_list',{}],['instrument_describe',{name:'wood_flute'}],['engine_info',{}]]) {
      const result = await call('tools/call',{name:tool,arguments:args});
      const value = JSON.parse(result.content[0].text);
      const row = {name,tool,format:args.format,compact:compact(value),pretty:tokens(JSON.stringify(value,null,2))};
      if (tool === 'song_source') {
        const {source, rev} = value;
        row.sourceRaw = tokens(source);
        row.validateAndApply = compact({source,strict:true})+compact({name,source,rev});
      }
      console.log(JSON.stringify(row));
    }
  }
} finally { child.stdin.end(); }
