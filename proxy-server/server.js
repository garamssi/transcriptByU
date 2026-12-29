const http = require('node:http');
const { spawn, execFileSync } = require('node:child_process');
const { buildClaudeInvocation } = require('./claude-invocation');

const isWindows = process.platform === 'win32';
const PORT = process.env.PORT || 3456;
const HOSTS = process.env.HOST ? [process.env.HOST] : ['127.0.0.1', '::1'];
const CLI_TIMEOUT = 120_000;
const MAX_CONCURRENT = 3;

let running = 0;
const queue = [];

function acquireSlot() {
  if (running < MAX_CONCURRENT) {
    running++;
    return Promise.resolve();
  }
  return new Promise((resolve) => queue.push(resolve));
}

function releaseSlot() {
  if (queue.length > 0) {
    const next = queue.shift();
    next();
  } else {
    running--;
  }
}

function callClaude(prompt, model) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    const errChunks = [];

    let invocation;
    try {
      invocation = buildClaudeInvocation({ prompt, model, isWindows, timeout: CLI_TIMEOUT });
    } catch (err) {
      reject(err);
      return;
    }

    const proc = spawn(invocation.command, invocation.args, invocation.options);

    proc.stdout.on('data', (d) => chunks.push(d));
    proc.stderr.on('data', (d) => errChunks.push(d));

    proc.on('error', (err) => {
      reject(new Error(`CLI_NOT_FOUND: ${err.message}`));
    });

    proc.on('close', (code) => {
      if (code !== 0) {
        const stderr = Buffer.concat(errChunks).toString().trim();
        const stdout = Buffer.concat(chunks).toString().trim();
        reject(new Error(`CLI_EXIT_${code}: ${(stderr || stdout || '(no output)').slice(0, 300)}`));
      } else {
        resolve(Buffer.concat(chunks).toString().trim());
      }
    });

    if (invocation.stdinInput !== null) {
      proc.stdin.on('error', (e) => console.error(`[stdin] ${e.message}`));
      proc.stdin.write(invocation.stdinInput);
      proc.stdin.end();
    }
  });
}

function setCors(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
}

function sendJson(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(data));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString()));
      } catch (e) {
        reject(new Error('INVALID_JSON'));
      }
    });
    req.on('error', reject);
  });
}

async function handleRequest(req, res) {
  setCors(res);

  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }

  const url = req.url.split('?')[0];

  if (req.method === 'GET' && url === '/health') {
    return sendJson(res, 200, { status: 'ok' });
  }

  if (req.method === 'POST' && url === '/translate') {
    const start = Date.now();
    try {
      const { systemPrompt, userText, model } = await readBody(req);
      const prompt = `${systemPrompt}\n\n${userText}`;
      console.log(`[translate] model: ${model || 'default'}, prompt: ${prompt.length} chars (queue: ${queue.length}, running: ${running}/${MAX_CONCURRENT})`);

      await acquireSlot();
      let result;
      try {
        result = await callClaude(prompt, model);
      } finally {
        releaseSlot();
      }

      const elapsed = ((Date.now() - start) / 1000).toFixed(1);
      console.log(`[translate] done in ${elapsed}s, response: ${result.length} chars`);

      return sendJson(res, 200, { result });
    } catch (err) {
      console.error(`[translate] error: ${err.message}`);
      return sendJson(res, 500, { error: err.message });
    }
  }

  sendJson(res, 404, { error: 'Not found' });
}

try {
  const version = execFileSync('claude', ['--version'], { encoding: 'utf-8', timeout: 5000, shell: isWindows }).trim();
  console.log(`Claude CLI: ${version}`);
} catch {
  console.error('WARNING: claude CLI를 찾을 수 없습니다. PATH를 확인하세요.');
}

for (const host of HOSTS) {
  const server = http.createServer(handleRequest);
  server.on('error', (err) => {
    if (host === '::1' && ['EADDRNOTAVAIL', 'EAFNOSUPPORT'].includes(err.code)) return;
    console.error(`서버를 시작하지 못했습니다 (${host}:${PORT}): ${err.message}`);
    process.exit(1);
  });
  server.listen(PORT, host);
}

console.log(`Claude Code 프록시 서버: http://localhost:${PORT}`);
console.log('  /health     — 헬스체크');
console.log('  /translate  — 번역');
