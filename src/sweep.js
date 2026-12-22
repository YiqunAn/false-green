import { createOmega, defineWorkflow, inputStep, tool, toolStep, outputStep } from '@future-agi/omega-core';
import { retryDelay } from '../samples/delay.js';
import { retryEligible } from '../samples/retry.js';

export const SHARD_SIZE = 200000;
const RADIX = 1000001;
const WIDTH = BigInt(RADIX);
const SPACE = WIDTH ** 3n;

function startOf(index) {
  if (!Number.isSafeInteger(index) || index < 0) throw new RangeError('Invalid shard index');
  const start = BigInt(index) * BigInt(SHARD_SIZE);
  if (start + BigInt(SHARD_SIZE) > SPACE) throw new RangeError('Shard would wrap the input space');
  return start;
}

// Each ordinal has three radix digits. The low digit fixes the cap.
// For a fixed cap, 65536 is coprime to the odd radix, so the middle
// digit visits each attempt once. The high digit rotates over all bases
// from a boundary-biased starting point. No two triples can coincide.
function point(ordinal) {
  const cap = Number(ordinal % WIDTH);
  const layer = Number(ordinal / WIDTH);
  const offset = layer % RADIX;
  const attempt = (cap + offset * 65536) % RADIX;
  const threshold = Math.floor(cap / Math.max(attempt, 1));
  const slot = (cap + offset) % 4;
  const firstBase = slot === 3 ? cap * 500003 + offset * 7919 : Math.max(0, threshold + slot - 1);
  const base = (Math.floor(layer / RADIX) + firstBase) % RADIX;
  return [attempt, base, cap];
}

function explore(index) {
  const start = startOf(index);
  const counts = { below: 0, at: 0, above: 0 };
  let mismatches = 0;
  let firstMismatch = null;
  let witness = null;
  for (let i = 0; i < SHARD_SIZE; i++) {
    const [attempt, base, cap] = point(start + BigInt(i));
    const product = BigInt(attempt) * BigInt(base);
    const limit = BigInt(cap);
    counts[product < limit ? 'below' : product === limit ? 'at' : 'above']++;
    const expectedDelay = Number(product > limit ? limit : product);
    const expectedEligible = attempt !== 0 && BigInt(attempt) <= limit;
    const delay = retryDelay(attempt, base, cap);
    const eligible = retryEligible(attempt, cap);
    if (delay !== expectedDelay || eligible !== expectedEligible) {
      mismatches++;
      firstMismatch ??= { args: [attempt, base, cap],
        observed: { delay, eligible }, expected: { delay: expectedDelay, eligible: expectedEligible } };
    }
    if (witness === null && attempt === cap && attempt > 0 && eligible === true) {
      witness = { args: [attempt, cap], expected: true, observed: eligible,
        strict: attempt > 0 && attempt < cap };
    }
  }
  return { index, checked: SHARD_SIZE, counts, mismatches, firstMismatch, witness };
}

function review(raw, index) {
  const report = JSON.parse(raw);
  const start = startOf(index);
  // Independent replay: Number multiplication is exact throughout this domain
  // (the largest product is 10^12). This does not reuse the Explorer's oracle.
  const counts = { below: 0, at: 0, above: 0 };
  let mismatches = 0;
  let firstMismatch = null;
  let witness = null;
  for (let i = 0; i < SHARD_SIZE; i++) {
    const [attempt, base, cap] = point(start + BigInt(i));
    const product = attempt * base;
    if (product < cap) counts.below++;
    else if (product > cap) counts.above++;
    else counts.at++;
    const expected = { delay: product <= cap ? product : cap,
      eligible: attempt >= 1 && cap >= attempt };
    const observed = { delay: retryDelay(attempt, base, cap), eligible: retryEligible(attempt, cap) };
    if (observed.delay !== expected.delay || observed.eligible !== expected.eligible) {
      mismatches++;
      firstMismatch ??= { args: [attempt, base, cap], observed, expected };
    }
    if (witness === null && attempt > 0 && attempt === cap && observed.eligible === true) {
      witness = { args: [attempt, cap], expected: true, observed: observed.eligible,
        strict: attempt > 0 && cap > attempt };
    }
  }
  const verified = { index, checked: SHARD_SIZE, counts, mismatches, firstMismatch, witness };
  // Exact comparison rejects missing/extra fields, invalid counters and altered evidence.
  if (JSON.stringify(report) !== JSON.stringify(verified)) throw new Error('Shard review failed');
  return verified;
}

export async function exploreShard(index) {
  startOf(index);
  let explored = false;
  let reviewed = false;
  let reviewedOutput;
  const explorer = tool({ name: 'Explorer', description: 'Explore a unique deterministic shard.',
    inputSchema: { index: 'number' }, execute: async ({ index: requested }) => {
      if (explored || requested !== index) throw new Error('Invalid Explorer state');
      explored = true;
      return JSON.stringify(explore(requested));
    } });
  const reviewer = tool({ name: 'Reviewer', description: 'Independently replay counts and evidence.',
    inputSchema: { payload: 'string' }, execute: async ({ payload }) => {
      if (!explored || reviewed || typeof payload !== 'string') throw new Error('Invalid Reviewer state');
      const verified = review(payload, index);
      reviewedOutput = JSON.stringify(verified);
      reviewed = true;
      return verified;
    } });
  const workflow = defineWorkflow({ name: 'DeepSweep', steps: [inputStep(),
    toolStep('explore', explorer, { arguments: { index: '{{input.index}}' }, failOnError: true }),
    toolStep('review', reviewer, { arguments: { payload: '{{nodes.explore.content}}' }, failOnError: true }),
    outputStep('final', { inputFrom: 'nodes.review.content' }),
  ] });
  const result = await createOmega({ providers: [], journal: false }).runWorkflow(workflow, { index });
  if (result.status !== 'succeeded' || !reviewed || JSON.stringify(result.output) !== reviewedOutput) {
    throw new Error('Sweep workflow failed');
  }
  return result.output;
}
