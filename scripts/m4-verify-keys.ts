/**
 * M4 key-path verification (PM M4 task 2026-11-24).
 *
 * For every sis.* slot in src/selectors.ts, checks that the key path's leaf
 * key is LITERALLY present as a JSON key in the named fixture file. Used to
 * decide UNVERIFIED -> VERIFIED. Prints slot, path, fixture and verdict.
 *
 * Regex note (fix 2026-11-24, m4-review must-fix): the original pattern only
 * matched the legacy unverified("sis.x", "...") helper form, so it silently
 * verified ZERO entries after slots were flipped to object literals. This
 * version matches the object-literal form used by every current sis slot
 * (slot, value, status, provenance) and still matches the legacy helper form.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PROJECT_ROOT } from "../src/lib/config.js";

const src = readFileSync(join(PROJECT_ROOT, "src", "selectors.ts"), "utf8");
const reObj = /slot: "(sis\.[a-zA-Z]+)",\s*value: "([^"]+)",\s*status: "(?:UN)?VERIFIED",\s*provenance: "[^"]*?(fixtures\/sis\/[a-zA-Z0-9\-.]+\.json)/g;
const reLegacy = /unverified\(\s*"(sis\.[a-zA-Z]+)",\s*"[^"]*?(fixtures\/sis\/[a-zA-Z0-9\-.]+\.json)/g;

const byFile = new Map<string, Array<[string, string | null]>>();
for (const re of [reObj, reLegacy]) {
  let m: RegExpExecArray | null;
  while ((m = re.exec(src)) !== null) {
    const [, slot, pathOrFile, maybeFile] = m;
    const file = maybeFile ?? pathOrFile;
    const path = maybeFile ? pathOrFile : null;
    const list = byFile.get(file) ?? [];
    list.push([slot, path]);
    byFile.set(file, list);
  }
}

let checked = 0;
for (const [file, items] of byFile) {
  const txt = readFileSync(join(PROJECT_ROOT, file), "utf8");
  console.log(`== ${file}`);
  for (const [slot, path] of items) {
    if (path === null) {
      console.log(`NOVALUE ${slot} -> (UNVERIFIED slot, nothing to check)`);
      continue;
    }
    checked++;
    const leaf = path.split(".").pop() ?? path;
    const needle = `"${leaf}"`;
    const present = txt.includes(needle);
    // Leaf matching on array paths (data[].key) can false-positive when the
    // leaf also exists elsewhere in the fixture (e.g. top-level "status" in an
    // error envelope). Treat those as advisory only; an empty list means no
    // item key can be truly VERIFIED regardless of a leaf hit.
    const advisory = path.includes("[]");
    console.log(`${present ? (advisory ? "LITERAL-LEAF " : "LITERAL ") : "MISSING "}${slot} -> ${path}${advisory ? " (advisory: array path, leaf match only)" : ""}`);
  }
}
console.log(`checked ${checked} key paths across ${byFile.size} fixture files`);
if (checked === 0) {
  console.error("WARNING: zero key paths matched the regex, verifier is stale");
  process.exitCode = 1;
}
