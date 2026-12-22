// Run from any directory with Node 24. Output is a standalone, offline HTML file.
import {readFileSync, writeFileSync} from 'node:fs';
import {verifyEvidence} from '../scripts/verify-evidence.js';
const here = path => new URL(path, import.meta.url);
const {summary, audit, eventCount} = verifyEvidence('policy-09036');
const archive = here('../evidence/' + summary.id + '/shift.jsonl.gz');
const payload = readFileSync(archive).toString('base64');
const data = JSON.stringify({summary, audit, eventCount}).replaceAll('<', '\\u003c');
const html = readFileSync(here('report.html'), 'utf8')
  .replace('<!--STYLE-->', () => readFileSync(here('report.css'), 'utf8'))
  .replace('/*APP*/', () => readFileSync(here('report.js'), 'utf8'))
  .replace('/*SUMMARY*/', () => data)
  .replace('/*LOG*/', () => payload);
writeFileSync(here('False-Green.html'), html);
console.log(summary.id, eventCount, 'events.', Buffer.byteLength(html), 'bytes.');
