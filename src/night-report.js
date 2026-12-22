import { readFileSync, writeFileSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { renderReport } from './report.js';

// Kept separate so report-only callers can refresh the handoff without running work.
export function refreshNightReport(ledger) {
  for (const name of ['summary.json', 'index.html', 'index.html.tmp']) ledger.safe(name);
  const summary = JSON.parse(readFileSync(join(ledger.path, 'summary.json'), 'utf8'));
  const html = renderReport({ ...summary, night: ledger.state });
  writeFileSync(join(ledger.path, 'index.html.tmp'), html, { encoding: 'utf8', flush: true });
  renameSync(join(ledger.path, 'index.html.tmp'), join(ledger.path, 'index.html'));
}
