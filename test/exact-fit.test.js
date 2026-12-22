import test from 'node:test';
import assert from 'node:assert/strict';
import { decide, reference } from '../src/shift-policy.js';
const p = {limit:8,base:500,cap:250,reserve:100,budget:850};
const x = {attempt:1,elapsed:500,hint:0};
test('Allow a retry at the exact deadline', () => {
  assert.equal(decide(p, x), 250);
  assert.equal(reference(p, x), 250);
  assert.equal(decide(p, x,'deadline'), -1);
});
