import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import test from 'node:test';
import {html} from '../briefing/build.mjs';

test('offline briefing allows only its compiled CSS and application script', () => {
  const hash = tag => {
    const body = html.split('<'+tag+'>')[1].split('</'+tag+'>')[0];
    return createHash('sha256').update(body).digest('base64');
  };
  const policy = html.split('http-equiv="Content-Security-Policy" content="')[1].split('"')[0];
  assert.equal(policy, "default-src 'none'; script-src 'sha256-"+hash('script')+
    "'; style-src 'sha256-"+hash('style')+"'; base-uri 'none'; form-action 'none'");
  assert.ok(!html.includes(' style='));
  assert.ok(html.includes('<h2 id="dialogTitle">Run details</h2>'));
});
