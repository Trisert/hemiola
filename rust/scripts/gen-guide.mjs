// Regenerate rust/src/guide.rs from ../../lib/guide.mjs: node rust/scripts/gen-guide.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GUIDE_TOPICS, GUIDE_ORDER, GUIDE_ALIASES } from '../../lib/guide.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const outPath = path.resolve(here, '../src/guide.rs');

function rawStr(s) {
  let h = '##';
  while (s.includes('"' + h)) h += '#';
  return 'r' + h + '"' + s + '"' + h;
}
function rustStr(s) {
  return JSON.stringify(s);
}

let out = '//! In-tool guide (generated from lib/guide.mjs; do not edit by hand).\n\n';
out += `const TOPIC_ORDER: [&str; ${GUIDE_ORDER.length}] = [\n`;
for (const k of GUIDE_ORDER) out += `    ${rustStr(k)},\n`;
out += '];\n\n';
for (const k of GUIDE_ORDER) {
  out += `const GUIDE_${k.toUpperCase()}: &str = ${rawStr(GUIDE_TOPICS[k])};\n\n`;
}
out += 'fn topic_text(key: &str) -> Option<&\'static str> {\n    match key {\n';
for (const k of GUIDE_ORDER) out += `        ${rustStr(k)} => Some(GUIDE_${k.toUpperCase()}),\n`;
out += '        _ => None,\n    }\n}\n\n';
out += 'fn alias_target(key: &str) -> Option<&\'static str> {\n    match key {\n';
for (const [a, t] of Object.entries(GUIDE_ALIASES)) out += `        ${rustStr(a)} => Some(${rustStr(t)}),\n`;
out += '        _ => None,\n    }\n}\n\n';
out += `fn guide_overview() -> String {
    let lines = TOPIC_ORDER
        .iter()
        .map(|t| format!("  hem guide {t}"))
        .collect::<Vec<_>>()
        .join("\\n");
    format!(
        "Hemiola in-tool guide. Topics:\\n{lines}\\n\\nUse: hem guide <topic>   or   hem describe <command|topic>\\nMCP: hemiola_guide {{topic?}}"
    )
}

pub fn guide_for(topic: Option<&str>) -> String {
    let Some(raw) = topic else {
        return guide_overview();
    };
    if raw.is_empty() {
        return guide_overview();
    }
    let key = raw.trim().to_lowercase();
    if let Some(text) = topic_text(&key) {
        return text.to_string();
    }
    if let Some(target) = alias_target(&key) {
        if let Some(text) = topic_text(target) {
            return text.to_string();
        }
    }
    format!("Unknown topic: {raw}\\n\\n{}", guide_overview())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn overview_lists_all_topics_and_usage() {
        let overview = guide_for(None);
        for t in TOPIC_ORDER {
            assert!(
                overview.contains(&format!("hem guide {t}")),
                "overview missing topic {t}"
            );
        }
        assert!(overview.contains("hem guide <topic>"));
        assert!(overview.contains("hem describe <command|topic>"));
        assert!(overview.contains("MCP: hemiola_guide {topic?}"));
        assert_eq!(guide_for(Some("")), overview);
    }

    #[test]
    fn each_topic_has_heading() {
        let cases = [
            ("start", "# Hemiola — start"),
            ("scripting", "# Scripting contract"),
            ("mini", "# Mini-notation"),
            ("patterns", "# Patterns & combinators"),
            ("cli", "# CLI reference"),
            ("daemon", "# Daemon, sessions, snapshots"),
            ("mcp", "# MCP server"),
            ("troubleshooting", "# Troubleshooting"),
            ("examples", "# Example song"),
        ];
        for (topic, heading) in cases {
            let text = guide_for(Some(topic));
            assert!(text.starts_with(heading), "bad heading for {topic}: {text}");
            assert_ne!(text, guide_for(None));
        }
        assert!(guide_for(Some("start")).contains("native Rust host"));
        let ex = guide_for(Some("examples"));
        assert!(ex.contains("minimal.js"));
        assert!(ex.contains("ambient.js"));
        assert!(ex.contains("breakbeat.js"));
    }

    #[test]
    fn aliases_resolve_like_node() {
        let cases = [
            ("song", "scripting"),
            ("script", "scripting"),
            ("notes", "mini"),
            ("notation", "mini"),
            ("pattern", "patterns"),
            ("session", "daemon"),
            ("snapshots", "daemon"),
            ("snapshot", "daemon"),
            ("tool", "mcp"),
            ("tools", "mcp"),
            ("help", "start"),
            ("render", "cli"),
            ("events", "cli"),
            ("analyze", "cli"),
            ("scaffold", "cli"),
            ("doctor", "cli"),
            ("serve", "cli"),
            ("song_script", "mcp"),
            ("song_inspect", "mcp"),
            ("song_patch", "mcp"),
            ("song_render", "mcp"),
            ("song_status", "mcp"),
            ("song_events", "mcp"),
            ("song_snapshot_save", "mcp"),
            ("song_snapshot_restore", "mcp"),
            ("song_snapshot_list", "mcp"),
            ("session_list", "mcp"),
        ];
        for (alias, target) in cases {
            assert_eq!(guide_for(Some(alias)), guide_for(Some(target)), "alias {alias}");
        }
        assert_eq!(guide_for(Some("  Scripting  ")), guide_for(Some("scripting")));
        assert_eq!(guide_for(Some("SONG")), guide_for(Some("scripting")));
    }

    #[test]
    fn unknown_topic_keeps_original_and_appends_overview() {
        let out = guide_for(Some("bogus"));
        assert_eq!(out, format!("Unknown topic: bogus\\n\\n{}", guide_for(None)));
        let blank = guide_for(Some("   "));
        assert!(blank.starts_with("Unknown topic:    \\n\\n"));
    }

    #[test]
    fn guide_documents_phase_preserving_s16le_and_hsp1() {
        let scripting = guide_for(Some("scripting"));
        for needle in [
            ".s16le",
            "mono 48 kHz",
            "requires source audio",
            "NOT independent instrumental synthesis",
            "floor: default 0.2, range 0..10",
            "cutoffHz: default 11200, range 100..24000",
            "0..1.25",
            "64,000,000",
            "HSP1 (.hsp)",
            "NO",
            "25,165,824",
            "song_validate",
        ] {
            assert!(
                scripting.contains(needle),
                "scripting guide missing {needle}"
            );
        }
        let mcp = guide_for(Some("mcp"));
        assert!(mcp.contains("engine_info"));
        assert!(mcp.contains("phasePreserving"));
        assert!(mcp.contains(".s16le"));
        assert!(mcp.contains("HSP1"));
    }
}
`;
fs.writeFileSync(outPath, out);
console.log('guide.rs', out.length, 'topics', GUIDE_ORDER.length);
