#!/usr/bin/env node
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptDir = dirname(fileURLToPath(import.meta.url));
const projectRoot = resolve(scriptDir, '..');
const rendererPath = join(scriptDir, 'render-anny-preview.py');
const port = Number(process.env.ANNY_PREVIEW_PORT ?? 8787);
const localVenvPython = join(projectRoot, '.venv-anny', 'bin', 'python');
const pythonBin = process.env.ANNY_PYTHON || (existsSync(localVenvPython) ? localVenvPython : 'python3');

function sendCors(response) {
  response.setHeader('Access-Control-Allow-Origin', '*');
  response.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
  response.setHeader('Access-Control-Allow-Headers', 'Content-Type');
}

function readRequestBody(request) {
  return new Promise((resolveBody, rejectBody) => {
    let body = '';
    request.setEncoding('utf8');
    request.on('data', (chunk) => {
      body += chunk;
      if (body.length > 1_000_000) {
        request.destroy();
        rejectBody(new Error('Request body too large'));
      }
    });
    request.on('end', () => resolveBody(body));
    request.on('error', rejectBody);
  });
}

function runRenderer(inputPath, outputPath, extraArgs = []) {
  return new Promise((resolveRun, rejectRun) => {
    const child = spawn(pythonBin, [rendererPath, ...extraArgs, inputPath, outputPath], {
      cwd: projectRoot,
      env: process.env,
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString();
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
    });
    child.on('error', rejectRun);
    child.on('close', (code) => {
      if (code === 0) {
        resolveRun({ stdout, stderr });
        return;
      }

      rejectRun(new Error((stderr || stdout || `Renderer exited with ${code}`).trim()));
    });
  });
}

function parsePointCount(requestUrl) {
  const url = new URL(requestUrl, `http://127.0.0.1:${port}`);
  const raw = Number(url.searchParams.get('count') ?? 1800);

  if (!Number.isFinite(raw)) {
    return 1800;
  }

  return Math.max(120, Math.min(Math.round(raw), 8000));
}

async function handlePreview(request, response) {
  let workDir = null;

  try {
    const body = await readRequestBody(request);
    JSON.parse(body);

    workDir = await mkdtemp(join(tmpdir(), 'anny-preview-'));
    const inputPath = join(workDir, 'settings.json');
    const outputPath = join(workDir, 'preview.glb');
    await writeFile(inputPath, body, 'utf8');
    await runRenderer(inputPath, outputPath);

    const glb = await readFile(outputPath);
    sendCors(response);
    response.writeHead(200, {
      'Content-Type': 'model/gltf-binary',
      'Cache-Control': 'no-store',
      'Content-Length': glb.length,
    });
    response.end(glb);
  } catch (error) {
    sendCors(response);
    response.writeHead(500, { 'Content-Type': 'application/json' });
    response.end(JSON.stringify({
      error: error instanceof Error ? error.message : 'Unknown Anny preview error',
      python: pythonBin,
    }));
  } finally {
    if (workDir) {
      void rm(workDir, { recursive: true, force: true });
    }
  }
}

async function handlePointCloud(request, response) {
  let workDir = null;

  try {
    const body = await readRequestBody(request);
    JSON.parse(body);

    workDir = await mkdtemp(join(tmpdir(), 'anny-points-'));
    const inputPath = join(workDir, 'settings.json');
    const outputPath = join(workDir, 'points.json');
    await writeFile(inputPath, body, 'utf8');
    await runRenderer(inputPath, outputPath, [
      '--mode',
      'points',
      '--point-count',
      String(parsePointCount(request.url)),
    ]);

    const json = await readFile(outputPath);
    sendCors(response);
    response.writeHead(200, {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
      'Content-Length': json.length,
    });
    response.end(json);
  } catch (error) {
    sendCors(response);
    response.writeHead(500, { 'Content-Type': 'application/json' });
    response.end(JSON.stringify({
      error: error instanceof Error ? error.message : 'Unknown Anny point cloud error',
      python: pythonBin,
    }));
  } finally {
    if (workDir) {
      void rm(workDir, { recursive: true, force: true });
    }
  }
}

const server = createServer(async (request, response) => {
  sendCors(response);

  if (request.method === 'OPTIONS') {
    response.writeHead(204);
    response.end();
    return;
  }

  if (request.method === 'GET' && request.url === '/health') {
    response.writeHead(200, { 'Content-Type': 'application/json' });
    response.end(JSON.stringify({ ok: true, python: pythonBin }));
    return;
  }

  if (request.method === 'POST' && request.url === '/preview.glb') {
    await handlePreview(request, response);
    return;
  }

  if (request.method === 'POST' && request.url?.startsWith('/point-cloud.json')) {
    await handlePointCloud(request, response);
    return;
  }

  response.writeHead(404, { 'Content-Type': 'application/json' });
  response.end(JSON.stringify({ error: 'Not found' }));
});

server.listen(port, '127.0.0.1', () => {
  console.log(`Anny preview server listening on http://127.0.0.1:${port}`);
  console.log(`Python: ${pythonBin}`);
});
