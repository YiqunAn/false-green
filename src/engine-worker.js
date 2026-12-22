// Private worker: only engine-validated bundled source reaches this process.
let input = '';
for await (const chunk of process.stdin) {
  input += chunk;
  if (input.length > 65536) process.exit(1);
}
let result;
try {
  const { source, exportName, cases } = JSON.parse(input);
  let module;
  try {
    module = await import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`);
  } catch (error) {
    result = { status: error instanceof SyntaxError ? 'invalid' : 'error', reason: error.name };
  }
  if (!result) {
    result = { status: 'passed' };
    for (const [index, test] of cases.entries()) {
      try {
        const actual = module[exportName](...test.args);
        if (actual !== test.expected) {
          result = { status: 'mismatch', failedCase: index, actual, expected: test.expected };
          break;
        }
      } catch (error) {
        result = { status: 'error', failedCase: index, reason: error.name };
        break;
      }
    }
  }
} catch {
  result = { status: 'error', reason: 'Malformed worker request' };
}
process.stdout.write(JSON.stringify(result));
