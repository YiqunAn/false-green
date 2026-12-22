import { retryEligible } from '../samples/retry.js';
import { retryDelay } from '../samples/delay.js';

// A client must leave space for the request after waiting. A server's
// Retry-After hint is a minimum, even when it exceeds the local backoff cap.
export function decide(policy, input, fault = 'none') {
  const { limit, base, cap, reserve, budget } = policy;
  const { attempt, elapsed, hint } = input;
  if (!retryEligible(attempt, fault === 'lastRetry' ? limit - 1 : limit)) return -1;
  const backoff = fault === 'uncapped' ? attempt * base : retryDelay(attempt, base, cap);
  const delay = fault === 'hintClipped' ? Math.min(cap, Math.max(backoff, hint)) : Math.max(backoff, hint);
  const total = elapsed + delay + (fault === 'noReserve' ? 0 : reserve);
  return (fault === 'deadline' ? total < budget : total <= budget) ? delay : -1;
}

// Independent contract calculation, no calls into the fixture or mutation code.
export function reference(p, x) {
  if (x.attempt < 1 || x.attempt > p.limit) return -1;
  const product = BigInt(x.attempt) * BigInt(p.base);
  let wait = product > BigInt(p.cap) ? p.cap : Number(product);
  if (x.hint > wait) wait = x.hint;
  return wait > p.budget - p.reserve - x.elapsed ? -1 : wait;
}

export const faults = {
  lastRetry: 'Loses the last allowed attempt',
  deadline: 'Rejects an exact fit at the deadline',
  hintClipped: 'Clips a server hint above the local backoff cap',
  noReserve: 'Leaves no time for the request itself',
  uncapped: 'Omits the local backoff cap',
};
export const contract = 'Integers in milliseconds. Attempt must be 1 through limit inclusive. ' +
  'wait = max(min(attempt * base, cap), hint). Return wait if elapsed + wait + reserve <= budget. ' +
  'Otherwise return -1. Invalid attempts also return -1. All inputs are nonnegative.';

// Test profiles span client retry counts, base times, caps, request time
// allowances and remaining connection budgets. Walk a permutation, never wrap.
const axes = [[2,3,4,5,6,8,10,12], [25,50,75,100,125,200,250,500,750,1000],
  [100,200,250,500,750,1000,1500,2000,3000,5000], [10,25,50,100,250,500],
  [50,100,200,500,1000,2000,5000,10000]];
export const capacity = axes.reduce((n, values) => n * values.length, 1);
export function profile(index) {
  if (!Number.isSafeInteger(index) || index < 0 || index >= capacity) throw new Error('No remaining profiles');
  let ordinal = (index * 7919 + 137) % capacity;
  const [limit, base, cap, reserve, slack] = axes.map(values => {
    const selected = values[ordinal % values.length];
    ordinal = Math.floor(ordinal / values.length);
    return selected;
  });
  return { limit, base, cap, reserve, budget: cap + reserve + slack };
}

export function screening(policy) {
  const cases = [{attempt:0, elapsed:0, hint:0}, {attempt:1, elapsed:0, hint:0},
    {attempt:policy.limit + 1, elapsed:0, hint:0}, {attempt:1,elapsed:policy.budget,hint:0}];
  for (const x of cases) {
    if (decide(policy, x) !== reference(policy, x)) throw new Error('Baseline disagreement');
  }
  return Object.keys(faults).filter(name =>
    (name !== 'uncapped' || policy.limit * policy.base > policy.cap) &&
    cases.every(x => decide(policy, x, name) === reference(policy, x)));
}

export function validateProposal(policy, target, proposal) {
  if (!screening(policy).includes(target)) throw new Error('Not an open target');
  const { attempt, hint, elapsed, expected } = proposal;
  const input = {attempt, elapsed, hint};
  if (!Object.values(input).every(n => Number.isSafeInteger(n) && n >= 0 && n <= 1000000)
      || !Number.isSafeInteger(expected) || expected < -1 || expected > 1000000) {
    throw new Error('Incorrect proposed test shape');
  }
  const actual = decide(policy, input);
  const mutant = decide(policy, input, target);
  const oracle = reference(policy, input);
  if (actual !== oracle) throw new Error('Fixture disagrees with reference');
  const reason = expected !== actual ? 'Wrong expectation' :
    actual === mutant ? 'Selected change survived' : 'Verified';
  const detected = Object.keys(faults).filter(name => decide(policy,input,name) !== actual);
  return {input, expected, actual, mutant, oracle, reason, detected};
}
