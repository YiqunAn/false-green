import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parse, tokenizer } from 'acorn';

const root = new URL('../', import.meta.url);
const files = new Set(['samples/retry.js', 'samples/delay.js']);
const replacements = {
  '<': '<=', '<=': '<', '>': '>=', '>=': '>',
  '===': '!==', '!==': '===', '==': '!=', '!=': '==',
  '+': '-', '-': '+', '*': '+', '/': '*', '&&': '||', '||': '&&',
};

export function discover() {
  const rules = JSON.parse(readFileSync(new URL('samples/cases.json', root), 'utf8'));
  const mutants = [];
  for (const rule of rules) {
    if (!files.has(rule.file)) throw new Error('Unknown fixture');
    const source = readFileSync(new URL(rule.file, root), 'utf8');
    const ast = parse(source, { ecmaVersion: 'latest', sourceType: 'module' });
    const tokens = [...tokenizer(source, { ecmaVersion: 'latest', locations: true })];
    function visit(node) {
      if (!node || typeof node !== 'object') return;
      if (['BinaryExpression', 'LogicalExpression'].includes(node.type)) {
        const replacement = replacements[node.operator];
        const token = tokens.find(t => t.start >= node.left.end && t.end <= node.right.start
          && source.slice(t.start, t.end) === node.operator);
        if (replacement && token) {
          const mutated = source.slice(0, token.start) + replacement + source.slice(token.end);
          const binding = { ...rule, source, position: token.start, original: node.operator, replacement };
          const id = createHash('sha256').update(JSON.stringify(binding)).digest('hex');
          mutants.push({ id, file: rule.file, line: token.loc.start.line,
            column: token.loc.start.column + 1, original: node.operator, replacement,
            source, mutated, exportName: rule.exportName, contract: rule.contract, cases: rule.cases });
        }
      }
      for (const value of Object.values(node)) {
        if (Array.isArray(value)) value.forEach(visit);
        else if (value && typeof value === 'object') visit(value);
      }
    }
    visit(ast);
  }
  return mutants;
}

function run(source, exportName, cases) {
  return new Promise(resolve => {
    const child = spawn(process.execPath, ['--max-old-space-size=64',
      fileURLToPath(new URL('./engine-worker.js', import.meta.url))],
    { env: {}, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    let output = '', bytes = 0, done = false;
    const finish = result => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve(result);
    };
    const timer = setTimeout(() => {
      child.kill();
      finish({ status: 'timeout' });
    }, 2000);
    const collect = (chunk, stdout) => {
      bytes += chunk.length;
      if (bytes > 16384) {
        child.kill();
        finish({ status: 'error', reason: 'Output limit exceeded' });
      } else if (stdout) output += chunk.toString('utf8');
    };
    child.stdout.on('data', chunk => collect(chunk, true));
    child.stderr.on('data', chunk => collect(chunk, false));
    child.on('error', () => finish({ status: 'error', reason: 'Worker launch failed' }));
    child.stdin.on('error', () => {});
    child.on('close', code => {
      if (code !== 0) return finish({ status: 'error', reason: 'Worker exited unsuccessfully' });
      try {
        finish(JSON.parse(output));
      } catch {
        finish({ status: 'error', reason: 'Invalid worker response' });
      }
    });
    child.stdin.end(JSON.stringify({ source, exportName, cases }));
  });
}

export async function evaluate(mutant, extraCases = []) {
  const result = (status, baselinePassed, failedCase = null, evidence = {}) =>
    ({ status, baselinePassed, failedCase, ...evidence });
  const trusted = discover().find(item => item.id === mutant?.id);
  if (!trusted || Object.keys(trusted).some(key =>
    JSON.stringify(trusted[key]) !== JSON.stringify(mutant[key]))) {
    return result('invalid', false, null, { reason: 'Not a bundled mutation' });
  }
  const arity = trusted.cases[0].args.length;
  if (!Array.isArray(extraCases) || extraCases.length > 100 || extraCases.some(test =>
    !test || !Array.isArray(test.args) || test.args.length !== arity ||
    test.args.some(n => !Number.isInteger(n) || n < 0 || n > 1000000) ||
    !(typeof test.expected === 'boolean' || (typeof test.expected === 'number' && Number.isFinite(test.expected))))) {
    return result('invalid', false, null, { reason: 'Cases must obey the documented numeric domain' });
  }
  const cases = [...trusted.cases, ...extraCases];
  const baseline = await run(trusted.source, trusted.exportName, cases);
  if (baseline.status !== 'passed') {
    return result(baseline.status === 'mismatch' ? 'baseline_failed' : baseline.status,
      false, baseline.failedCase ?? null, { phase: 'original', evidence: baseline });
  }
  const outcome = await run(trusted.mutated, trusted.exportName, cases);
  const status = outcome.status === 'passed' ? 'survived'
    : outcome.status === 'mismatch' ? 'killed' : outcome.status;
  return result(status, true, outcome.failedCase ?? null, { phase: 'mutant', evidence: outcome });
}
