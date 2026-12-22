import { spawn } from 'node:child_process';
import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import { resolve, join } from 'node:path';

const executable = process.platform === 'win32' ? 'tirion.exe' : 'tirion';
const allowed = ['PATH', 'PATHEXT', 'SystemRoot', 'WINDIR', 'COMSPEC', 'TEMP', 'TMP',
  'HOME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'PROGRAMDATA', 'TIRION_HOME',
  'TIRION_DISABLE_TELEMETRY', 'TIRION_DISABLE_UPDATE_CHECK', 'TIRION_DISABLE_SELF_UPDATE',
  'DO_NOT_TRACK', 'CODEX_HOME'];

function environment() {
  const env = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (allowed.some(name => name.toLowerCase() === key.toLowerCase())) env[key] = value;
  }
  Object.assign(env, { TIRION_DISABLE_TELEMETRY: '1', TIRION_DISABLE_UPDATE_CHECK: '1',
    TIRION_DISABLE_SELF_UPDATE: '1', DO_NOT_TRACK: '1' });
  return env;
}

function invoke(args, input, cwd, env) {
  return new Promise((resolveResult, reject) => {
    const child = spawn(executable, args, { cwd, env, shell: false, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    let output = '';
    let size = 0;
    let failed = false;
    const timer = setTimeout(() => { failed = true; child.kill(); }, 100000);
    const fail = () => { clearTimeout(timer); reject(new Error('Tirion invocation failed')); };
    child.on('error', fail);
    child.stdin.on('error', () => { failed = true; child.kill(); });
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', chunk => {
      size += chunk.length;
      if (size > 1000000) { failed = true; child.kill(); } else output += chunk.toString('utf8');
    });
    child.stderr.on('data', chunk => {
      size += chunk.length;
      if (size > 1000000) { failed = true; child.kill(); }
    });
    child.on('close', code => {
      clearTimeout(timer);
      if (failed || code !== 0) return fail();
      try { resolveResult(JSON.parse(output)); } catch { fail(); }
    });
    child.stdin.end(input);
  });
}

export async function askTirion(role, prompt) {
  if (!['Analyst', 'Engineer'].includes(role) || typeof prompt !== 'string' || !prompt.trim() || prompt.length > 128000) {
    throw new Error('Invalid Tirion request');
  }
  const root = resolve('.work');
  await mkdir(root, { recursive: true });
  const scratch = await mkdtemp(join(root, 'author-'));
  try {
    const env = environment();
    const auth = await invoke(['auth', 'status', '--json', 'openai_codex'], '', scratch, env);
    // Require explicit OAuth evidence; never infer it from general login success.
    const profiles = auth.data?.statuses;
    const provider = Array.isArray(profiles)
      ? profiles.find(profile => profile.provider === 'openai_codex') ?? profiles[0] : undefined;
    if (!provider || provider.oauth !== true || provider.oauth_configured !== true ||
        provider.env_set || provider.fallback_env_set || provider.credentials_json_env_set) {
      throw new Error('ChatGPT OAuth route unavailable');
    }
    const result = await invoke([
      '--in-process', '--build-provider-profile', 'openai_codex', '--build-base-model', 'gpt-6.1-sol',
      '--mode', 'ask', '--shell-sandbox', 'required', '--deny-tool', '*', '--prompt-permission-mode', 'fail-on-ask',
      '--no-subagents', '--no-memory-auto-save', '--max-model-requests', '1', '--ephemeral',
      '--quiet', '--timeout', '90', '--format', 'result-json', '--prompt', '-',
    ], `${role}\n${prompt}`, scratch, env);
    if (result.provider !== 'openai_codex' || typeof result.final_text !== 'string' ||
        !result.final_text.trim() || result.final_text.length > 16000) throw new Error('Invalid Tirion result');
    return result.final_text;
  } catch {
    throw new Error('Tirion OAuth request failed');
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}
