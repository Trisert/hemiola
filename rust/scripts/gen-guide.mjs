// Regenerate rust/src/guide.rs from ../../lib/guide.mjs: node rust/scripts/gen-guide.mjs
import fs from 'node:fs';
import { GUIDE_TOPICS, GUIDE_ORDER } from '../../lib/guide.mjs';
const aliases = { song:'scripting',script:'scripting',notes:'mini',notation:'mini',pattern:'patterns',session:'daemon',snapshots:'daemon',snapshot:'daemon',tool:'mcp',tools:'mcp',help:'start',render:'cli',events:'cli',analyze:'cli',scaffold:'cli',doctor:'cli',serve:'cli','song_script':'mcp','song_render':'mcp','song_status':'mcp','song_events':'mcp','song_snapshot_save':'mcp','song_snapshot_restore':'mcp','song_snapshot_list':'mcp','session_list':'mcp' };
function rawStr(s) { let h = '#'; while (s.includes('"' + h)) h += '#'; return 'r' + h + '"' + s + '"' + h; }
let out = '// generated from lib/guide.mjs — run node rust/scripts/gen-guide.mjs after editing guide topics\n';
out += 'pub const GUIDE_ORDER: &[&str] = &[' + GUIDE_ORDER.map((k) => JSON.stringify(k)).join(', ') + '];\n';
out += 'pub fn topic(key: &str) -> Option<&\'static str> {\n    match key {\n';
for (const k of GUIDE_ORDER) out += `        ${JSON.stringify(k)} => Some(${rawStr(GUIDE_TOPICS[k])}),\n`;
out += '        _ => None,\n    }\n}\n\n';
out += 'pub fn guide_for(topic: Option<&str>) -> String {\n    let Some(topic) = topic else { return guide_overview(); };\n    let key = topic.trim().to_lowercase();\n    if let Some(s) = self::topic(&key) { return s.to_string(); }\n    let alias = match key.as_str() {\n';
for (const [a, t] of Object.entries(aliases)) out += `        ${JSON.stringify(a)} => Some(${JSON.stringify(t)}),\n`;
out += '        _ => None,\n    };\n    if let Some(t) = alias { if let Some(s) = self::topic(t) { return s.to_string(); } }\n    format!("Unknown topic: {topic}\\n\\n{}", guide_overview())\n}\n\n';
out += 'pub fn guide_overview() -> String {\n    let mut s = String::from("Hemiola in-tool guide. Topics:\\n");\n    for t in GUIDE_ORDER { s.push_str(&format!("  hem-rs guide {t}\\n")); }\n    s.push_str("\\nUse: hem-rs guide <topic>   or   hem-rs describe <command|topic>\\nMCP: hemiola_guide {topic?}\\n");\n    s\n}\n';
fs.writeFileSync('rust/src/guide.rs', out);
console.log('guide.rs', out.length, 'topics', GUIDE_ORDER.length);
