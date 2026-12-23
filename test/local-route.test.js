import test from 'node:test';
import assert from 'node:assert/strict';
import { askLocal, checkModel, digest, model, tirionContent } from '../src/shift-provider.js';

test('Tirion unwraps complete JSON fences and preserves incomplete replies for rejection', () => {
  const body = '{"target":"deadline"}';
  assert.equal(tirionContent('```JSON\n' + body + '\n```'), body);
  assert.equal(tirionContent('```\n' + body + '\n```'), body);
  assert.equal(tirionContent(' ' + body + ' '), body);
  assert.equal(tirionContent('```' + body), '```' + body);
  assert.equal(tirionContent(body + ' '.repeat(100000) + 'x').length, body.length + 100001);
});

test('pinned model and JSON request stay on the single local endpoint', async t => {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    calls.push(url);
    assert.equal(options.redirect, 'error');
    assert.ok(options.signal);
    if (url.endsWith('/tags')) return Response.json({models:[{name:model,digest}]});
    const body = JSON.parse(options.body);
    assert.equal(body.think, false);
    assert.equal(body.stream, false);
    assert.equal(body.model, model);
    assert.equal(body.messages.at(-1).content, 'test');
    assert.deepEqual(body.format, {type:'object'});
    assert.deepEqual(options.headers, {'Content-Type':'application/json'});
    return Response.json({model,done:true,message:{content:'{}'}});
  });
  await checkModel();
  assert.equal(await askLocal('test',{type:'object'}),'{}');
  assert.deepEqual(calls,['http://127.0.0.1:15671/api/tags','http://127.0.0.1:15671/api/chat']);
});

test('wrong model, unavailable server, redirect and truncation fail without another endpoint', async t => {
  const queue = [
    Response.json({models:[{name:model,digest:'wrong'}]}),
    new Response(null,{status:503}),
    new Response(null,{status:307,headers:{location:'https://example.invalid'}}),
    Response.json({model:'another',done:true,message:{content:'{}'}}),
    Response.json({model,done:true,done_reason:'length',message:{content:'{}'}}),
  ];
  const mocked = t.mock.method(globalThis, 'fetch', async (url,options) => {
    assert.equal(new URL(url).origin,'http://127.0.0.1:15671');
    assert.equal(options.redirect,'error');
    return queue.shift();
  });
  await assert.rejects(checkModel(),/Pinned/);
  for (let i=0;i<4;i++) await assert.rejects(askLocal('test',{}));
  assert.equal(mocked.mock.callCount(),5);
});
