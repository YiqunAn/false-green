// Run from any directory with Node 24. Output is a standalone, offline HTML file.
import {readFileSync, writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {verifyEvidence} from '../scripts/verify-evidence.js';
const here = path => new URL(path, import.meta.url);
const {summary, audit, eventCount} = verifyEvidence('policy-09036');
const archive = here('../evidence/' + summary.id + '/shift.jsonl.gz');
const payload = readFileSync(archive).toString('base64');
// Hash exactly what the HTML parser sees, including its newline normalization.
const source = name => readFileSync(here(name), 'utf8').replace(/\r\n?/g,'\n');
const allow = bytes => "'sha256-" + createHash('sha256').update(bytes).digest('base64') + "'";
const css = source('report.css'), js = source('report.js');
const data = JSON.stringify({summary, audit, eventCount}).replaceAll('<', '\\u003c');
export const html = source('report.html')
  .replace('SCRIPT_HASH', () => allow(js))
  .replace('STYLE_HASH', () => allow(css))
  .replace('<!--STYLE-->', () => css)
  .replace('/*APP*/', () => js)
  .replace('/*SUMMARY*/', () => data)
  .replace('/*LOG*/', () => payload);
if (import.meta.main) {
  writeFileSync(here('False-Green.html'), html);
  console.log(summary.id, eventCount, 'events.', Buffer.byteLength(html), 'bytes.');
}
