import { agent, agentStep, createOmega, defineWorkflow, inputStep, outputStep } from '@future-agi/omega-core';
import { contract, faults, screening, validateProposal } from './shift-policy.js';
import { askLocal, askTirionLocal } from './shift-provider.js';

const schema = properties => ({type:'object', properties, required:Object.keys(properties),additionalProperties:false});
const input = {type:'integer',minimum:0,maximum:1000000};
const proposalSchema = schema({ attempt:input, elapsed:input, hint:input, expected:{...input,minimum:-1} });

async function pass(role, instructions, data, provider) {
  const member = agent({name:role,id:role.toLowerCase(),model:'local-shift',tools:[],instructions});
  const workflow = defineWorkflow({name:role+'Case',steps:[inputStep(),
    agentStep('reply',member,{inputFrom:'input'}),outputStep('output',{inputFrom:'nodes.reply.content'})]});
  let called = false;
  const runtime = createOmega({journal:false,providers:[{id:'local-shift',supports:['text'],
    async generate() {
      if (called) throw new Error('One response per step');
      called = true;
      const content = await provider(instructions+'\nEvidence:\n'+JSON.stringify(data));
      return {content:JSON.stringify(content)};
    }}]});
  const result = await runtime.runWorkflow(workflow,data);
  if (result.status !== 'succeeded' || !called) throw new Error('Local agent step failed');
  return JSON.parse(result.output);
}

function checkContent(raw, shape) {
  if (typeof raw !== 'string' || raw.length > 4096) throw new Error('Invalid answer');
  const data = JSON.parse(raw);
  if (!data || typeof data !== 'object' || Array.isArray(data) ||
      Object.keys(data).length !== shape.required.length ||
      !shape.required.every(key => Object.hasOwn(data, key))) throw new Error('Wrong keys');
  for (const [key,rule] of Object.entries(shape.properties)) {
    const value = data[key];
    if (rule.enum && !rule.enum.includes(value)) throw new Error('Unknown target');
    if (rule.type === 'string' && (typeof value !== 'string' || !value.trim() || value.length > 512))
      throw new Error('Invalid explanation');
    if (rule.type === 'integer' && (!Number.isSafeInteger(value) || value < rule.minimum || value > rule.maximum))
      throw new Error('Input out of range');
  }
  return data;
}

// Give the local model arithmetic context, never a proposed test or a verdict.
// The verifier still calculates the fixture, independent oracle and mutant.
function timing(policy) {
  const {base, cap, budget, reserve, limit} = policy;
  return {backoffs:Array.from({length:limit}, (_,i) => {
      const attempt = i+1;
      const raw = attempt*base;
      const capped = Math.min(raw,cap);
      return {attempt,raw,capped,slackWithoutHint:budget-reserve-capped,slackIgnoringReserve:budget-capped};
    })};
}

const boundaries = {
  lastRetry:'Exercise the last legal ordinal with ample time. Start with zero elapsed and no server hint so the budget cannot mask the bug. The original allows equality with limit.',
  deadline:'Find an EXACT FIT. With no server hint, slackWithoutHint is the greatest elapsed that still fits. Equality allows the wait.',
  hintClipped:'Start with zero elapsed. Pick a hint just ABOVE cap, but below budget minus reserve. The original must return this whole server hint, even above cap.',
  noReserve:'Use hint zero. Choose elapsed GREATER than slackWithoutHint but at most slackIgnoringReserve for your chosen attempt. Only the buggy function accepts this. The original rejects.',
  uncapped:'Use an ordinal whose raw delay exceeds cap. Start with zero elapsed and no hint. The correct delay is capped.',
};

export async function runCase({policy, history, useTirion, request, record}) {
  const open = screening(policy);
  const tested = name => (history[name]?.verified ?? 0)+(history[name]?.review ?? 0);
  const cutoff = open.map(tested).sort((a,b) => a-b)[Math.min(1, open.length-1)];
  const shortlist = open.filter(name => tested(name) <= cutoff);
  const options = Object.fromEntries(shortlist.map(k => [k,faults[k]]));
  const risk = schema({target:{type:'string',enum:shortlist}, reason:{type:'string'}});
  const plan = await pass('Analyst',
    'You are a mutation tester. '+contract+' Select a target ONLY from the options object. Each option describes a BUG introduced in the mutant. ' +
    'History is coverage data, not a list of choices. Explain the boundary to test in one sentence without numerical predictions. ' +
    'Return exactly {"target":"one exact key from options","reason":"..."} as JSON.',
    {policy,options,history:Object.fromEntries(shortlist.map(name => [name,history[name] ?? {verified:0,review:0}]))},
    prompt => request('Analyst',1,prompt,risk,useTirion));
  let feedback;
  for (let attempt = 1; attempt <= 2; attempt++) {
    const proposal = await pass('Engineer',
      'Choose a test input which produces DIFFERENT return values for the correct function and its buggy version. '+contract+
      ' The analyst selected a bug, not a rule of the original. Use the timing table for this profile. With hint zero, wait is capped. '+
      'When elapsed is at most slackWithoutHint and hint is zero, expected is the capped delay in ms. '+
      'Expected must be the CORRECT function result, never the bug result. '+boundaries[plan.target]+
      (feedback ? (feedback.actual !== feedback.mutant
        ? ' The previous input already distinguished them. Keep the input, fix expected using the original actual observation.'
        : ' Both versions agreed on the previous input. Change the input to expose the boundary. Do not repeat it.') : '')+
      ' Output exactly {"attempt":integer,"elapsed":integer,"hint":integer,"expected":integer}.',
      {policy,plan:{target:plan.target},bug:options[plan.target],timing:timing(policy),...(feedback && {feedback}),
        testGoal:boundaries[plan.target]},
      prompt => request('Engineer',attempt,prompt,proposalSchema,false));
    feedback = validateProposal(policy,plan.target,proposal);
    record({target:plan.target,attempt,...feedback});
    if (feedback.reason === 'Verified') return {status:'verified',checked:attempt,plan,evidence:feedback};
  }
  return {status:'review',checked:2,plan,evidence:feedback};
}
export async function generate(prompt, shape, tirion, adapter) {
  const send = adapter ?? (tirion ? askTirionLocal : askLocal);
  return checkContent(await send(prompt,shape),shape);
}
