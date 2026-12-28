import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const OUT_DIR = path.resolve(process.cwd(), 'test-results');
fs.mkdirSync(OUT_DIR, { recursive: true });

const EXTERNAL_SITE = (process.env.SITE_URL || '').trim();
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.mp3': 'audio/mpeg',
  '.wasm': 'application/wasm',
  '.json': 'application/json',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/plain; charset=utf-8',
  '.png': 'image/png',
};

function startStaticServer() {
  const server = http.createServer((req, res) => {
    try {
      const url = new URL(req.url, 'http://127.0.0.1');
      let rel = decodeURIComponent(url.pathname);
      if (rel.endsWith('/')) rel += 'index.html';
      const filePath = path.resolve(ROOT, '.' + rel);
      if (filePath !== ROOT && !filePath.startsWith(ROOT + path.sep)) {
        res.writeHead(403);
        res.end('Forbidden');
        return;
      }
      fs.stat(filePath, (err, stat) => {
        if (err || !stat.isFile()) {
          res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('Not found');
          return;
        }
        res.writeHead(200, {
          'Content-Type': MIME[path.extname(filePath)] || 'application/octet-stream',
          'Content-Length': stat.size,
          'Cache-Control': 'no-store',
        });
        if (req.method === 'HEAD') {
          res.end();
          return;
        }
        fs.createReadStream(filePath).pipe(res);
      });
    } catch (_) {
      res.writeHead(400);
      res.end('Bad request');
    }
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({ server, baseURL: `http://127.0.0.1:${port}/` });
    });
  });
}

function debugUrl(base) {
  const url = new URL(base);
  url.searchParams.set('debug', '1');
  return url.href;
}

function assertAudio(events, kind) {
  const expected = kind === 'capture' ? 0.64 : 0.39;
  const match = events.find(
    (event) => event.type === 'buffer' && typeof event.duration === 'number' && Math.abs(event.duration - expected) <= 0.08
  );
  assert.ok(match, `audio ${kind} (${expected}s) tidak diputar; events=${JSON.stringify(events)}`);
  return match;
}

function round(value, digits = 2) {
  return Number(Number(value).toFixed(digits));
}

async function centerOf(page, square) {
  const box = await page.locator(`#board .square[data-square="${square}"]`).boundingBox();
  assert.ok(box && box.width > 0 && box.height > 0, `kotak ${square} tidak terlihat`);
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

async function clickSquare(page, square) {
  const point = await centerOf(page, square);
  await page.mouse.move(point.x, point.y);
  await page.mouse.down();
  await page.mouse.up();
}

async function waitForBotReply(page) {
  await page.waitForFunction(
    () => {
      const d = window.__gambitDebug;
      return d && d.state.moveLog.length >= 2 && !d.state.engineBusy;
    },
    null,
    { timeout: 45000 }
  );
}

const report = {
  startedAt: new Date().toISOString(),
  mode: EXTERNAL_SITE ? 'live' : 'local',
  baseURL: null,
  checks: {},
  assets: {},
  perf: {},
  errors: { pageErrors: [], consoleErrors: [], failedRequests: [], httpErrors: [] },
  failure: null,
};

let server = null;
let browser = null;
let page = null;
let currentStep = 'boot';
let passed = 0;

async function check(name, fn) {
  currentStep = name;
  const started = Date.now();
  const value = await fn();
  passed += 1;
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    report.checks[name] = { ...value, durationMs: Date.now() - started };
  } else if (value !== undefined) {
    report.checks[name] = value;
  }
  console.log(`PASS ${name}`);
  return value;
}

async function main() {
  let baseURL;
  if (EXTERNAL_SITE) {
    baseURL = new URL(EXTERNAL_SITE).href;
    if (!baseURL.endsWith('/')) baseURL += '/';
  } else {
    const local = await startStaticServer();
    server = local.server;
    baseURL = local.baseURL;
  }
  report.baseURL = baseURL;
  console.log(`Gambit E2E (${report.mode}) -> ${baseURL}`);

  browser = await chromium.launch({
    headless: true,
    args: ['--autoplay-policy=no-user-gesture-required', '--disable-dev-shm-usage', '--no-sandbox'],
  });
  const context = await browser.newContext({
    viewport: { width: 1366, height: 900 },
    locale: 'id-ID',
    deviceScaleFactor: 1,
  });
  await context.addInitScript(() => {
    window.__audioEvents = [];
    window.__audioErrors = [];
    window.__longTasks = [];
    try {
      const originalStart = AudioBufferSourceNode.prototype.start;
      AudioBufferSourceNode.prototype.start = function patchedStart(...args) {
        try {
          window.__audioEvents.push({
            type: 'buffer',
            duration: this.buffer ? Number(this.buffer.duration.toFixed(3)) : null,
          });
        } catch (_) {}
        return originalStart.apply(this, args);
      };
    } catch (_) {}
    try {
      const originalPlay = HTMLMediaElement.prototype.play;
      HTMLMediaElement.prototype.play = function patchedPlay(...args) {
        try {
          window.__audioEvents.push({
            type: 'media',
            src: String(this.currentSrc || this.src || '').split('/').pop(),
          });
        } catch (_) {}
        const result = originalPlay.apply(this, args);
        if (result && typeof result.catch === 'function') {
          result.catch((error) => window.__audioErrors.push(String((error && error.name) || error)));
        }
        return result;
      };
    } catch (_) {}
    try {
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) window.__longTasks.push(Math.round(entry.duration));
      }).observe({ type: 'longtask', buffered: false });
    } catch (_) {}
  });

  page = await context.newPage();
  page.on('pageerror', (error) => report.errors.pageErrors.push(String(error && error.message ? error.message : error)));
  page.on('console', (message) => {
    if (message.type() === 'error') report.errors.consoleErrors.push(message.text());
  });
  page.on('requestfailed', (request) => {
    const failure = request.failure();
    report.errors.failedRequests.push(`${request.method()} ${request.url()} ${failure ? failure.errorText : 'failed'}`);
  });
  page.on('response', (response) => {
    if (response.status() >= 400) report.errors.httpErrors.push(`${response.status()} ${response.url()}`);
  });

  await page.goto(debugUrl(baseURL), { waitUntil: 'domcontentloaded', timeout: 60000 });

  await check('initial-load-and-engine-ready', async () => {
    await page.waitForFunction(() => Boolean(window.__gambitDebug), null, { timeout: 30000 });
    await page.waitForFunction(
      () => document.getElementById('engineStatusText')?.textContent?.trim() === 'Siap',
      null,
      { timeout: 60000 }
    );
    await page.waitForTimeout(250);
    const data = await page.evaluate(() => {
      const board = document.getElementById('board');
      window.__firstSquare = board.querySelector('.square');
      return {
        title: document.title,
        squares: board.querySelectorAll('.square').length,
        pieces: board.querySelectorAll('.piece').length,
        firstSquare: board.querySelector('.square')?.dataset.square || null,
        soundLabel: document.getElementById('soundBtn').textContent.trim(),
        engineStatus: document.getElementById('engineStatusText').textContent.trim(),
        statusTitle: document.getElementById('statusTitle').textContent.trim(),
      };
    });
    assert.match(data.title, /Gambit/);
    assert.equal(data.squares, 64);
    assert.equal(data.pieces, 32);
    assert.equal(data.firstSquare, 'a8');
    assert.equal(data.soundLabel, 'Suara: On');
    assert.equal(data.engineStatus, 'Siap');
    assert.equal(data.statusTitle, 'Giliranmu');
    await page.screenshot({ path: path.join(OUT_DIR, 'desktop.png'), fullPage: true });
    return data;
  });

  await check('static-assets-headers', async () => {
    const assets = [
      ['index.html', /text\/html/],
      ['js/app.js', /^(text|application)\/javascript/],
      ['styles.css', /text\/css/],
      ['audio/chess-move.mp3', /^audio\/mpeg/],
      ['audio/chess-capture.mp3', /^audio\/mpeg/],
      ['engine/stockfish-19-lite-single.wasm', /^application\/wasm/],
    ];
    const out = {};
    for (const [file, typePattern] of assets) {
      const response = await fetch(new URL(file, baseURL), { method: 'HEAD' });
      const contentType = response.headers.get('content-type') || '';
      out[file] = { status: response.status, contentType };
      assert.equal(response.status, 200, `${file} harus 200`);
      assert.match(contentType, typePattern, `${file} content-type salah: ${contentType}`);
    }
    report.assets = out;
    return out;
  });

  await check('unlock-audio-decode', async () => {
    await page.locator('#statusTitle').click();
    await page.waitForFunction(
      () => {
        const assets = window.__gambitDebug.soundAssets;
        return Boolean(assets && assets.move.buffer && assets.capture.buffer);
      },
      null,
      { timeout: 15000 }
    );
    const events = await page.evaluate(() => window.__audioEvents.slice());
    assert.equal(events.length, 0, 'unlock tidak boleh memutar suara');
    const durations = await page.evaluate(() => {
      const assets = window.__gambitDebug.soundAssets;
      return {
        move: Number(assets.move.buffer.duration.toFixed(3)),
        capture: Number(assets.capture.buffer.duration.toFixed(3)),
      };
    });
    return { audioEventsAfterUnlock: events.length, durations };
  });

  const normalMove = await check('perf-normal-move', async () => {
    const data = await page.evaluate(async () => {
      const d = window.__gambitDebug;
      const board = document.getElementById('board');
      d.startNewGame('w');
      d.state.humanColor = 'b';
      window.__audioEvents.length = 0;
      let added = 0;
      let removed = 0;
      const observer = new MutationObserver((records) => {
        for (const record of records) {
          added += record.addedNodes.length;
          removed += record.removedNodes.length;
        }
      });
      observer.observe(board, { childList: true, subtree: true });
      const start = performance.now();
      d.makeHumanMove('e2', 'e4');
      const ms = performance.now() - start;
      for (const record of observer.takeRecords()) {
        added += record.addedNodes.length;
        removed += record.removedNodes.length;
      }
      observer.disconnect();
      await new Promise((resolve) => setTimeout(resolve, 80));
      return {
        ms: +ms.toFixed(2),
        added,
        removed,
        sameFirstSquare: board.querySelector('.square') === window.__firstSquare,
        squares: board.querySelectorAll('.square').length,
        pieces: board.querySelectorAll('.piece').length,
        history: d.state.game.history(),
        moveLog: d.state.moveLog.map((move) => move.san),
        rows: document.querySelectorAll('.move-row').length,
        latestSan: document.querySelector('.move-san.is-latest')?.textContent || null,
        lastSquares: [...document.querySelectorAll('.square.is-last')].map((el) => el.dataset.square).sort(),
        audioEvents: window.__audioEvents.slice(),
        audioErrors: window.__audioErrors.slice(),
      };
    });
    assert.deepEqual(data.history, ['e4']);
    assert.deepEqual(data.moveLog, ['e4']);
    assert.equal(data.sameFirstSquare, true, 'node kotak papan tidak boleh dibuat ulang');
    assert.equal(data.squares, 64);
    assert.equal(data.pieces, 32);
    assert.equal(data.rows, 1);
    assert.equal(data.latestSan, 'e4');
    assert.deepEqual(data.lastSquares, ['e2', 'e4']);
    assert.deepEqual(data.audioErrors, []);
    assert.ok(data.ms < 100, `langkah normal terlalu lambat: ${data.ms}ms`);
    assert.ok(data.added <= 8 && data.removed <= 8, `mutasi DOM terlalu banyak: +${data.added}/-${data.removed}`);
    assertAudio(data.audioEvents, 'move');
    report.perf.normalMove = { ms: data.ms, added: data.added, removed: data.removed };
    return { ms: data.ms, added: data.added, removed: data.removed, sameFirstSquare: data.sameFirstSquare };
  });
  void normalMove;

  await check('perf-capture-move', async () => {
    const data = await page.evaluate(async () => {
      const d = window.__gambitDebug;
      const board = document.getElementById('board');
      d.state.humanColor = 'w';
      d.makeHumanMove('d7', 'd5');
      window.__audioEvents.length = 0;
      d.state.humanColor = 'b';
      let added = 0;
      let removed = 0;
      const observer = new MutationObserver((records) => {
        for (const record of records) {
          added += record.addedNodes.length;
          removed += record.removedNodes.length;
        }
      });
      observer.observe(board, { childList: true, subtree: true });
      const start = performance.now();
      d.makeHumanMove('e4', 'd5');
      const ms = performance.now() - start;
      for (const record of observer.takeRecords()) {
        added += record.addedNodes.length;
        removed += record.removedNodes.length;
      }
      observer.disconnect();
      await new Promise((resolve) => setTimeout(resolve, 80));
      const target = document.querySelector('.square[data-square="d5"] .piece');
      return {
        ms: +ms.toFixed(2),
        added,
        removed,
        sameFirstSquare: board.querySelector('.square') === window.__firstSquare,
        squares: board.querySelectorAll('.square').length,
        pieces: board.querySelectorAll('.piece').length,
        lastSan: d.state.moveLog[d.state.moveLog.length - 1]?.san || null,
        targetPiece: target ? target.dataset.color + target.dataset.type : null,
        opponentCaptured: document.querySelectorAll('#opponentCaptured img').length,
        opponentMaterial: document.getElementById('opponentMaterial').textContent,
        audioEvents: window.__audioEvents.slice(),
        audioErrors: window.__audioErrors.slice(),
      };
    });
    assert.equal(data.lastSan, 'exd5');
    assert.equal(data.targetPiece, 'wp');
    assert.equal(data.pieces, 31);
    assert.equal(data.opponentCaptured, 1);
    assert.equal(data.opponentMaterial, '+1');
    assert.equal(data.sameFirstSquare, true);
    assert.equal(data.squares, 64);
    assert.deepEqual(data.audioErrors, []);
    assert.ok(data.ms < 100, `langkah tangkap terlalu lambat: ${data.ms}ms`);
    assert.ok(data.added <= 8 && data.removed <= 8, `mutasi DOM terlalu banyak: +${data.added}/-${data.removed}`);
    assertAudio(data.audioEvents, 'capture');
    report.perf.captureMove = { ms: data.ms, added: data.added, removed: data.removed };
    return { ms: data.ms, added: data.added, removed: data.removed, sound: 'capture 0.64s' };
  });

  await check('drag-and-drop-real-input', async () => {
    await page.evaluate(() => {
      const d = window.__gambitDebug;
      d.startNewGame('w');
      window.__audioEvents.length = 0;
    });
    await page.waitForTimeout(80);
    const from = await centerOf(page, 'e2');
    const to = await centerOf(page, 'e4');
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.waitForTimeout(100);
    const selected = await page.evaluate(() => {
      const d = window.__gambitDebug;
      const square = document.querySelector('.square[data-square="e2"]');
      return {
        selected: d.state.selected,
        legalCount: d.state.legalMoves.size,
        hasE4: d.state.legalMoves.has('e4'),
        ghost: Boolean(document.querySelector('.drag-ghost')),
        lifted: Boolean(document.querySelector('.drag-ghost-inner.is-lifted')),
        selectedClass: square.classList.contains('is-selected'),
        originClass: square.classList.contains('is-origin'),
      };
    });
    assert.deepEqual(selected, {
      selected: 'e2',
      legalCount: 2,
      hasE4: true,
      ghost: true,
      lifted: true,
      selectedClass: true,
      originClass: true,
    });
    await page.mouse.move(to.x, to.y, { steps: 8 });
    await page.waitForTimeout(80);
    const hover = await page.evaluate(() => {
      const square = document.querySelector('.square[data-square="e4"]');
      return {
        hoverSquare: window.__gambitDebug.state.hoverSquare,
        isHover: square.classList.contains('is-hover'),
        isLegal: square.classList.contains('is-legal'),
      };
    });
    assert.deepEqual(hover, { hoverSquare: 'e4', isHover: true, isLegal: true });
    await page.mouse.up();
    const afterDrop = await page.evaluate(() => {
      const d = window.__gambitDebug;
      const board = document.getElementById('board');
      return {
        history: d.state.game.history(),
        moveLog: d.state.moveLog.map((move) => move.san),
        pieces: board.querySelectorAll('.piece').length,
        squares: board.querySelectorAll('.square').length,
        sameFirstSquare: board.querySelector('.square') === window.__firstSquare,
        rows: document.querySelectorAll('.move-row').length,
        latestSan: document.querySelector('.move-san.is-latest')?.textContent || null,
        lastSquares: [...document.querySelectorAll('.square.is-last')].map((el) => el.dataset.square).sort(),
        audioEvents: window.__audioEvents.slice(),
        audioErrors: window.__audioErrors.slice(),
      };
    });
    assert.deepEqual(afterDrop.history, ['e4']);
    assert.deepEqual(afterDrop.moveLog, ['e4']);
    assert.equal(afterDrop.pieces, 32);
    assert.equal(afterDrop.squares, 64);
    assert.equal(afterDrop.sameFirstSquare, true);
    assert.equal(afterDrop.rows, 1);
    assert.equal(afterDrop.latestSan, 'e4');
    assert.deepEqual(afterDrop.lastSquares, ['e2', 'e4']);
    assert.deepEqual(afterDrop.audioErrors, []);
    assertAudio(afterDrop.audioEvents, 'move');
    await page.waitForFunction(() => !document.querySelector('.drag-ghost'), null, { timeout: 3000 });

    await waitForBotReply(page);
    await page.waitForTimeout(180);
    const afterBot = await page.evaluate(() => {
      const d = window.__gambitDebug;
      const board = document.getElementById('board');
      return {
        history: d.state.game.history(),
        moveLog: d.state.moveLog.map((move) => move.san),
        engineBusy: d.state.engineBusy,
        sameFirstSquare: board.querySelector('.square') === window.__firstSquare,
        statusTitle: document.getElementById('statusTitle').textContent.trim(),
        rows: document.querySelectorAll('.move-row').length,
        latestSan: document.querySelector('.move-san.is-latest')?.textContent || null,
        audioEvents: window.__audioEvents.slice(),
        audioErrors: window.__audioErrors.slice(),
      };
    });
    assert.equal(afterBot.history.length, 2);
    assert.equal(afterBot.moveLog.length, 2);
    assert.equal(afterBot.moveLog[0], 'e4');
    assert.equal(afterBot.engineBusy, false);
    assert.equal(afterBot.sameFirstSquare, true);
    assert.equal(afterBot.statusTitle, 'Giliranmu');
    assert.equal(afterBot.rows, 1);
    assert.equal(afterBot.latestSan, afterBot.moveLog[1]);
    assert.deepEqual(afterBot.audioErrors, []);
    assert.equal(afterBot.audioEvents.length, 2);
    assertAudio(afterBot.audioEvents, 'move');
    return { afterDrag: afterDrop.moveLog, afterBot: afterBot.moveLog };
  });

  await check('undo-after-bot-reply', async () => {
    await page.locator('#undoBtn').click();
    await page.waitForTimeout(220);
    const data = await page.evaluate(() => {
      const d = window.__gambitDebug;
      const board = document.getElementById('board');
      const pieceAt = (square) => {
        const piece = document.querySelector(`.square[data-square="${square}"] .piece`);
        return piece ? piece.dataset.color + piece.dataset.type : null;
      };
      return {
        history: d.state.game.history(),
        moveLog: d.state.moveLog.map((move) => move.san),
        pieces: board.querySelectorAll('.piece').length,
        e2: pieceAt('e2'),
        e4: pieceAt('e4'),
        undoDisabled: document.getElementById('undoBtn').disabled,
        rows: document.querySelectorAll('.move-row').length,
        emptyMsg: Boolean(document.querySelector('.move-empty')),
        sameFirstSquare: board.querySelector('.square') === window.__firstSquare,
        lastSquares: [...document.querySelectorAll('.square.is-last')].map((el) => el.dataset.square),
      };
    });
    assert.deepEqual(data.history, []);
    assert.deepEqual(data.moveLog, []);
    assert.equal(data.pieces, 32);
    assert.equal(data.e2, 'wp');
    assert.equal(data.e4, null);
    assert.equal(data.undoDisabled, true);
    assert.equal(data.rows, 0);
    assert.equal(data.emptyMsg, true);
    assert.equal(data.sameFirstSquare, true);
    assert.deepEqual(data.lastSquares, []);
    return { moveLog: data.moveLog, e2: data.e2, undoDisabled: data.undoDisabled };
  });

  await check('click-to-move-and-undo', async () => {
    await page.evaluate(() => window.__gambitDebug.startNewGame('w'));
    await page.waitForTimeout(60);
    await clickSquare(page, 'd2');
    await page.waitForTimeout(80);
    const selected = await page.evaluate(() => {
      const d = window.__gambitDebug;
      return { selected: d.state.selected, hasD4: d.state.legalMoves.has('d4') };
    });
    assert.deepEqual(selected, { selected: 'd2', hasD4: true });
    await clickSquare(page, 'd4');
    await page.waitForTimeout(150);
    const afterClick = await page.evaluate(() => {
      const d = window.__gambitDebug;
      return { moveLog: d.state.moveLog.map((move) => move.san), selected: d.state.selected };
    });
    assert.equal(afterClick.moveLog[0], 'd4');
    assert.equal(afterClick.selected, null);
    await waitForBotReply(page);
    await page.waitForTimeout(150);
    const afterBot = await page.evaluate(() => {
      const d = window.__gambitDebug;
      return {
        moveLog: d.state.moveLog.map((move) => move.san),
        engineBusy: d.state.engineBusy,
        statusTitle: document.getElementById('statusTitle').textContent.trim(),
      };
    });
    assert.equal(afterBot.moveLog.length, 2);
    assert.equal(afterBot.engineBusy, false);
    assert.equal(afterBot.statusTitle, 'Giliranmu');
    await page.locator('#undoBtn').click();
    await page.waitForTimeout(200);
    const afterUndo = await page.evaluate(() => {
      const d = window.__gambitDebug;
      return {
        moveLog: d.state.moveLog.map((move) => move.san),
        pieces: document.querySelectorAll('#board .piece').length,
        undoDisabled: document.getElementById('undoBtn').disabled,
      };
    });
    assert.deepEqual(afterUndo, { moveLog: [], pieces: 32, undoDisabled: true });
    return { afterBot: afterBot.moveLog, afterUndo: afterUndo.moveLog };
  });

  await check('flip-board-persistent-squares', async () => {
    await page.evaluate(() => {
      window.__firstSquare = document.querySelector('#board .square');
    });
    await page.locator('#flipBtn').click();
    await page.waitForTimeout(120);
    const flipped = await page.evaluate(() => {
      const board = document.getElementById('board');
      const first = board.querySelector('.square');
      const piece = board.querySelector('.square[data-square="h1"] .piece');
      return {
        orientation: window.__gambitDebug.state.orientation,
        firstSquare: first?.dataset.square || null,
        firstPiece: piece ? piece.dataset.color + piece.dataset.type : null,
        squares: board.querySelectorAll('.square').length,
        pieces: board.querySelectorAll('.piece').length,
        rebuilt: first !== window.__firstSquare,
      };
    });
    assert.deepEqual(flipped, {
      orientation: 'b',
      firstSquare: 'h1',
      firstPiece: 'wr',
      squares: 64,
      pieces: 32,
      rebuilt: true,
    });
    await page.locator('#flipBtn').click();
    await page.waitForTimeout(120);
    const restored = await page.evaluate(() => {
      const board = document.getElementById('board');
      const first = board.querySelector('.square');
      const piece = board.querySelector('.square[data-square="a8"] .piece');
      window.__firstSquare = first;
      return {
        orientation: window.__gambitDebug.state.orientation,
        firstSquare: first?.dataset.square || null,
        firstPiece: piece ? piece.dataset.color + piece.dataset.type : null,
        squares: board.querySelectorAll('.square').length,
        pieces: board.querySelectorAll('.piece').length,
      };
    });
    assert.deepEqual(restored, {
      orientation: 'w',
      firstSquare: 'a8',
      firstPiece: 'br',
      squares: 64,
      pieces: 32,
    });
    return { flipped: flipped.firstSquare, restored: restored.firstSquare };
  });

  await check('sound-toggle-real-click', async () => {
    await page.evaluate(() => {
      const d = window.__gambitDebug;
      d.startNewGame('w');
      window.__audioEvents.length = 0;
    });
    await page.waitForTimeout(60);
    await page.locator('#soundBtn').click();
    const offLabel = (await page.locator('#soundBtn').textContent()).trim();
    assert.equal(offLabel, 'Suara: Off');
    const offEvents = await page.evaluate(async () => {
      const d = window.__gambitDebug;
      window.__audioEvents.length = 0;
      d.state.humanColor = 'b';
      d.makeHumanMove('e2', 'e4');
      await new Promise((resolve) => setTimeout(resolve, 140));
      return window.__audioEvents.slice();
    });
    assert.deepEqual(offEvents, [], 'suara harus mati saat toggle Off');
    await page.locator('#soundBtn').click();
    const onLabel = (await page.locator('#soundBtn').textContent()).trim();
    assert.equal(onLabel, 'Suara: On');
    const onEvents = await page.evaluate(async () => {
      const d = window.__gambitDebug;
      window.__audioEvents.length = 0;
      d.state.humanColor = 'w';
      d.makeHumanMove('g8', 'f6');
      await new Promise((resolve) => setTimeout(resolve, 100));
      return window.__audioEvents.slice();
    });
    assertAudio(onEvents, 'move');
    return { offLabel, onLabel, offEvents: offEvents.length, onEvents: onEvents.length };
  });

  await check('human-capture-material-and-sound', async () => {
    const data = await page.evaluate(() => {
      const d = window.__gambitDebug;
      d.startNewGame('w');
      d.state.game.load('rnbqkbnr/ppp1pppp/8/3p4/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2');
      d.state.humanColor = 'w';
      d.state.orientation = 'w';
      d.state.moveLog = [];
      d.state.lastMove = null;
      d.state.result = null;
      d.state.engineBusy = false;
      d.state.pendingPromotion = null;
      d.renderAll();
      window.__audioEvents.length = 0;
      d.makeHumanMove('e4', 'd5');
      const target = document.querySelector('.square[data-square="d5"] .piece');
      const result = {
        lastSan: d.state.moveLog[d.state.moveLog.length - 1]?.san || null,
        playerCaptured: document.querySelectorAll('#playerCaptured img').length,
        playerMaterial: document.getElementById('playerMaterial').textContent,
        opponentCaptured: document.querySelectorAll('#opponentCaptured img').length,
        opponentMaterial: document.getElementById('opponentMaterial').textContent,
        targetPiece: target ? target.dataset.color + target.dataset.type : null,
        audioEvents: window.__audioEvents.slice(),
        audioErrors: window.__audioErrors.slice(),
      };
      d.startNewGame('w');
      return result;
    });
    assert.equal(data.lastSan, 'exd5');
    assert.equal(data.playerCaptured, 1);
    assert.equal(data.playerMaterial, '+1');
    assert.equal(data.opponentCaptured, 0);
    assert.equal(data.opponentMaterial, '');
    assert.equal(data.targetPiece, 'wp');
    assert.deepEqual(data.audioErrors, []);
    assertAudio(data.audioEvents, 'capture');
    return { lastSan: data.lastSan, playerCaptured: data.playerCaptured, playerMaterial: data.playerMaterial };
  });

  await check('promotion-dialog-and-knight', async () => {
    await page.evaluate(() => {
      const d = window.__gambitDebug;
      d.startNewGame('w');
      d.state.game.load('4k3/P7/8/8/8/8/8/4K3 w - - 0 1');
      d.state.humanColor = 'w';
      d.state.orientation = 'w';
      d.state.moveLog = [];
      d.state.lastMove = null;
      d.state.result = null;
      d.state.engineBusy = false;
      d.state.pendingPromotion = null;
      d.state.engineInfo = { depth: 0, nodes: 0, pv: [] };
      d.state.evalCp = 0;
      d.state.evalMate = null;
      d.renderAll();
    });
    await page.waitForTimeout(60);
    await clickSquare(page, 'a7');
    await page.waitForTimeout(80);
    const selected = await page.evaluate(() => {
      const d = window.__gambitDebug;
      return { selected: d.state.selected, hasA8: d.state.legalMoves.has('a8') };
    });
    assert.deepEqual(selected, { selected: 'a7', hasA8: true });
    await clickSquare(page, 'a8');
    await page.waitForTimeout(100);
    const dialog = await page.evaluate(() => ({
      open: document.getElementById('promotionDialog').open,
      choices: [...document.querySelectorAll('#promotionChoices .promo-btn')].map((btn) => btn.dataset.piece),
    }));
    assert.equal(dialog.open, true);
    assert.deepEqual(dialog.choices, ['q', 'r', 'b', 'n']);
    const promoted = await page.evaluate(() => {
      const d = window.__gambitDebug;
      document.querySelector('#promotionChoices .promo-btn[data-piece="n"]').click();
      const piece = document.querySelector('.square[data-square="a8"] .piece');
      const result = {
        moveLog: d.state.moveLog.map((move) => move.san),
        pieceAtA8: piece ? piece.dataset.color + piece.dataset.type : null,
        pieces: document.querySelectorAll('#board .piece').length,
        dialogOpen: document.getElementById('promotionDialog').open,
        pending: d.state.pendingPromotion,
        sameFirstSquare: document.querySelector('#board .square') === window.__firstSquare,
      };
      d.startNewGame('w');
      return result;
    });
    assert.deepEqual(promoted.moveLog, ['a8=N']);
    assert.equal(promoted.pieceAtA8, 'wn');
    assert.equal(promoted.pieces, 3);
    assert.equal(promoted.dialogOpen, false);
    assert.equal(promoted.pending, null);
    assert.equal(promoted.sameFirstSquare, true);
    return { san: promoted.moveLog[0], pieceAtA8: promoted.pieceAtA8 };
  });

  const setupTwoPlies = async () => {
    await page.evaluate(() => {
      const d = window.__gambitDebug;
      d.startNewGame('w');
      d.state.humanColor = 'b';
      d.makeHumanMove('e2', 'e4');
      d.state.humanColor = 'w';
      d.makeHumanMove('d7', 'd5');
    });
    await page.waitForTimeout(60);
  };

  await check('new-game-confirm-reset', async () => {
    await setupTwoPlies();
    const before = await page.evaluate(() => ({
      moveLog: window.__gambitDebug.state.moveLog.map((move) => move.san),
      moveCount: document.getElementById('moveCount').textContent,
    }));
    assert.deepEqual(before.moveLog, ['e4', 'd5']);
    assert.equal(before.moveCount, '2');
    await page.locator('#newGameBtn').click();
    await page.waitForTimeout(80);
    const dialog = await page.evaluate(() => ({
      open: document.getElementById('confirmDialog').open,
      title: document.getElementById('confirmTitle').textContent.trim(),
    }));
    assert.equal(dialog.open, true);
    assert.match(dialog.title, /game baru/i);
    await page.locator('#confirmOk').click();
    await page.waitForTimeout(150);
    const after = await page.evaluate(() => {
      const d = window.__gambitDebug;
      const board = document.getElementById('board');
      return {
        moveLog: d.state.moveLog.map((move) => move.san),
        pieces: board.querySelectorAll('.piece').length,
        squares: board.querySelectorAll('.square').length,
        rows: document.querySelectorAll('.move-row').length,
        emptyMsg: Boolean(document.querySelector('.move-empty')),
        undoDisabled: document.getElementById('undoBtn').disabled,
        captured: document.querySelectorAll('#playerCaptured img, #opponentCaptured img').length,
        confirmOpen: document.getElementById('confirmDialog').open,
        sameFirstSquare: board.querySelector('.square') === window.__firstSquare,
      };
    });
    assert.deepEqual(after, {
      moveLog: [],
      pieces: 32,
      squares: 64,
      rows: 0,
      emptyMsg: true,
      undoDisabled: true,
      captured: 0,
      confirmOpen: false,
      sameFirstSquare: true,
    });
    return { dialogOpen: dialog.open, after };
  });

  await check('resign-game-over-and-play-again', async () => {
    await setupTwoPlies();
    await page.locator('#resignBtn').click();
    await page.waitForTimeout(80);
    const confirm = await page.evaluate(() => ({
      open: document.getElementById('confirmDialog').open,
      title: document.getElementById('confirmTitle').textContent.trim(),
    }));
    assert.equal(confirm.open, true);
    assert.match(confirm.title, /menyerah/i);
    await page.locator('#confirmOk').click();
    await page.waitForTimeout(200);
    const over = await page.evaluate(() => ({
      dialogOpen: document.getElementById('gameOverDialog').open,
      title: document.getElementById('gameOverTitle').textContent.trim(),
      moves: document.getElementById('gameOverMoves').textContent.trim(),
      emblem: document.getElementById('gameOverEmblem').textContent.trim(),
      statusTitle: document.getElementById('statusTitle').textContent.trim(),
      resignDisabled: document.getElementById('resignBtn').disabled,
      undoDisabled: document.getElementById('undoBtn').disabled,
    }));
    assert.equal(over.dialogOpen, true);
    assert.equal(over.title, 'Kamu menyerah');
    assert.equal(over.moves, '1 langkah dimainkan');
    assert.equal(over.emblem, '♚');
    assert.match(over.statusTitle, /menyerah/i);
    assert.equal(over.resignDisabled, true);
    assert.equal(over.undoDisabled, false);
    await page.locator('#gameOverAgain').click();
    await page.waitForTimeout(150);
    const reset = await page.evaluate(() => {
      const d = window.__gambitDebug;
      const board = document.getElementById('board');
      return {
        dialogOpen: document.getElementById('gameOverDialog').open,
        moveLog: d.state.moveLog.map((move) => move.san),
        result: d.state.result,
        pieces: board.querySelectorAll('.piece').length,
        squares: board.querySelectorAll('.square').length,
        rows: document.querySelectorAll('.move-row').length,
        sameFirstSquare: board.querySelector('.square') === window.__firstSquare,
      };
    });
    assert.deepEqual(reset, {
      dialogOpen: false,
      moveLog: [],
      result: null,
      pieces: 32,
      squares: 64,
      rows: 0,
      sameFirstSquare: true,
    });
    return { over: over.title, moves: over.moves, reset: true };
  });

  await check('checkmate-game-review', async () => {
    await page.evaluate(() => {
      const d = window.__gambitDebug;
      d.startNewGame('w');
      const play = (humanAfter, from, to) => {
        d.state.humanColor = humanAfter;
        d.makeHumanMove(from, to);
      };
      play('b', 'f2', 'f3');
      play('w', 'e7', 'e5');
      play('b', 'g2', 'g4');
      play('w', 'd8', 'h4');
    });
    await page.waitForFunction(() => document.getElementById('gameOverDialog').open, null, {
      timeout: 8000,
    });
    const over = await page.evaluate(() => ({
      title: document.getElementById('gameOverTitle').textContent.trim(),
      emblem: document.getElementById('gameOverEmblem').textContent.trim(),
      moves: document.getElementById('gameOverMoves').textContent.trim(),
      reviewDisabled: document.getElementById('gameOverReview').disabled,
      reviewBtnHidden: document.getElementById('reviewBtn').hidden,
      moveLog: window.__gambitDebug.state.moveLog.map((move) => move.san),
      winner: window.__gambitDebug.state.result && window.__gambitDebug.state.result.winner,
    }));
    assert.match(over.title, /Skakmat/);
    assert.equal(over.emblem, '♚');
    assert.equal(over.moves, '2 langkah dimainkan');
    assert.equal(over.reviewDisabled, false);
    assert.equal(over.reviewBtnHidden, false);
    assert.equal(over.winner, 'b');
    assert.deepEqual(over.moveLog, ['f3', 'e5', 'g4', 'Qh4#']);

    await page.locator('#gameOverReview').click();
    await page.waitForFunction(
      () => {
        const review = window.__gambitDebug.state.review;
        return Boolean(review) && review.status !== 'analyzing';
      },
      null,
      { timeout: 25000 }
    );
    const review = await page.evaluate(() => {
      const review = window.__gambitDebug.state.review;
      const board = document.getElementById('board');
      return {
        dialogOpen: document.getElementById('gameOverDialog').open,
        panelHidden: document.getElementById('reviewPanel').hidden,
        status: review.status,
        error: review.error,
        total: review.total,
        ply: review.ply,
        summary: { ...review.summary },
        qualities: review.results.map((item) => (item ? item.quality : null)),
        bestSans: review.results.map((item) => (item ? item.bestSan : null)),
        statusTitle: document.getElementById('statusTitle').textContent.trim(),
        statusDetail: document.getElementById('statusDetail').textContent.trim(),
        marks: [...document.querySelectorAll('#moveList .move-san[data-quality]')].map(
          (el) => el.dataset.ply + ':' + el.dataset.quality
        ),
        chips: document.querySelectorAll('#reviewSummary .review-chip').length,
        reviewBtnHidden: document.getElementById('reviewBtn').hidden,
        undoDisabled: document.getElementById('undoBtn').disabled,
        prevDisabled: document.getElementById('reviewPrev').disabled,
        nextDisabled: document.getElementById('reviewNext').disabled,
        squares: board.querySelectorAll('.square').length,
        pieces: board.querySelectorAll('.piece').length,
      };
    });
    assert.equal(review.dialogOpen, false);
    assert.equal(review.panelHidden, false);
    assert.equal(review.status, 'done');
    assert.equal(review.error, null);
    assert.equal(review.total, 4);
    assert.equal(review.ply, 0);
    assert.equal(review.qualities[3], 'best');
    assert.equal(review.bestSans[3], 'Qh4#');
    assert.ok(
      review.qualities.every((quality) =>
        ['best', 'good', 'inaccuracy', 'mistake', 'blunder'].includes(quality)
      ),
      `kualitas tidak lengkap: ${JSON.stringify(review.qualities)}`
    );
    assert.equal(review.marks.length, 4);
    assert.equal(review.chips, 5);
    const summaryTotal = Object.values(review.summary).reduce((sum, count) => sum + count, 0);
    assert.equal(
      summaryTotal,
      2,
      `ringkasan harus menghitung 2 langkah Putih: ${JSON.stringify(review.summary)}`
    );
    assert.equal(review.statusTitle, 'Review Game');
    assert.match(review.statusDetail, /Posisi awal/);
    assert.equal(review.reviewBtnHidden, true);
    assert.equal(review.undoDisabled, true);
    assert.equal(review.prevDisabled, true);
    assert.equal(review.nextDisabled, false);
    assert.equal(review.squares, 64);
    assert.equal(review.pieces, 32);

    await page.locator('#reviewNext').click();
    await page.waitForTimeout(60);
    const atPly1 = await page.evaluate(() => {
      const d = window.__gambitDebug;
      const pieceAt = (square) => {
        const piece = document.querySelector(`.square[data-square="${square}"] .piece`);
        return piece ? piece.dataset.color + piece.dataset.type : null;
      };
      return {
        ply: d.state.review.ply,
        f2: pieceAt('f2'),
        f3: pieceAt('f3'),
        prevDisabled: document.getElementById('reviewPrev').disabled,
        plyLabel: document.getElementById('reviewPly').textContent.trim(),
        currentSan: document.querySelector('.move-san.is-review-current')?.textContent || null,
        lastSquares: [...document.querySelectorAll('.square.is-last')]
          .map((el) => el.dataset.square)
          .sort(),
        sameFirstSquare: document.querySelector('#board .square') === window.__firstSquare,
      };
    });
    assert.deepEqual(atPly1, {
      ply: 1,
      f2: null,
      f3: 'wp',
      prevDisabled: false,
      plyLabel: 'Langkah 1/4',
      currentSan: 'f3',
      lastSquares: ['f2', 'f3'],
      sameFirstSquare: true,
    });

    await page.locator('#moveList .move-san[data-ply="3"]').click();
    await page.waitForTimeout(60);
    const atEnd = await page.evaluate(() => {
      const d = window.__gambitDebug;
      const pieceAt = (square) => {
        const piece = document.querySelector(`.square[data-square="${square}"] .piece`);
        return piece ? piece.dataset.color + piece.dataset.type : null;
      };
      return {
        ply: d.state.review.ply,
        h4: pieceAt('h4'),
        d8: pieceAt('d8'),
        nextDisabled: document.getElementById('reviewNext').disabled,
        plyLabel: document.getElementById('reviewPly').textContent.trim(),
        currentSan: document.querySelector('.move-san.is-review-current')?.textContent || null,
        lastSquares: [...document.querySelectorAll('.square.is-last')]
          .map((el) => el.dataset.square)
          .sort(),
        statusDetail: document.getElementById('statusDetail').textContent.trim(),
        kingInCheck: document.querySelector('.square[data-square="e1"]').classList.contains('is-check'),
        sameFirstSquare: document.querySelector('#board .square') === window.__firstSquare,
      };
    });
    assert.equal(atEnd.ply, 4);
    assert.equal(atEnd.h4, 'bq');
    assert.equal(atEnd.d8, null);
    assert.equal(atEnd.nextDisabled, true);
    assert.equal(atEnd.plyLabel, 'Langkah 4/4');
    assert.equal(atEnd.currentSan, 'Qh4#');
    assert.deepEqual(atEnd.lastSquares, ['d8', 'h4']);
    assert.match(atEnd.statusDetail, /Qh4#/);
    assert.equal(atEnd.kingInCheck, true);
    assert.equal(atEnd.sameFirstSquare, true);

    await page.keyboard.press('ArrowLeft');
    await page.waitForTimeout(50);
    const afterKey = await page.evaluate(() => window.__gambitDebug.state.review.ply);
    assert.equal(afterKey, 3);

    await page.locator('#reviewExit').click();
    await page.waitForTimeout(80);
    const exited = await page.evaluate(() => {
      const d = window.__gambitDebug;
      const pieceAt = (square) => {
        const piece = document.querySelector(`.square[data-square="${square}"] .piece`);
        return piece ? piece.dataset.color + piece.dataset.type : null;
      };
      return {
        review: d.state.review,
        panelHidden: document.getElementById('reviewPanel').hidden,
        statusTitle: document.getElementById('statusTitle').textContent.trim(),
        reviewBtnHidden: document.getElementById('reviewBtn').hidden,
        annotated: document.querySelectorAll('#moveList .move-san[data-quality]').length,
        markers: document.querySelectorAll('#moveList .move-san[data-ply]').length,
        h4: pieceAt('h4'),
        lastSquares: [...document.querySelectorAll('.square.is-last')]
          .map((el) => el.dataset.square)
          .sort(),
        latestSan: document.querySelector('.move-san.is-latest')?.textContent || null,
        undoDisabled: document.getElementById('undoBtn').disabled,
      };
    });
    assert.equal(exited.review, null);
    assert.equal(exited.panelHidden, true);
    assert.match(exited.statusTitle, /Skakmat/);
    assert.equal(exited.reviewBtnHidden, false);
    assert.equal(exited.annotated, 0);
    assert.equal(exited.markers, 0);
    assert.equal(exited.h4, 'bq');
    assert.deepEqual(exited.lastSquares, ['d8', 'h4']);
    assert.equal(exited.latestSan, 'Qh4#');
    assert.equal(exited.undoDisabled, false);

    await page.locator('#reviewBtn').click();
    await page.waitForFunction(() => Boolean(window.__gambitDebug.state.review), null, {
      timeout: 5000,
    });
    await page.locator('#newGameBtn').click();
    await page.waitForTimeout(150);
    const resetDuringReview = await page.evaluate(() => {
      const d = window.__gambitDebug;
      const board = document.getElementById('board');
      return {
        review: d.state.review,
        panelHidden: document.getElementById('reviewPanel').hidden,
        result: d.state.result,
        moveLog: d.state.moveLog.map((move) => move.san),
        pieces: board.querySelectorAll('.piece').length,
        squares: board.querySelectorAll('.square').length,
        rows: document.querySelectorAll('.move-row').length,
        reviewBtnHidden: document.getElementById('reviewBtn').hidden,
        sameFirstSquare: board.querySelector('.square') === window.__firstSquare,
      };
    });
    assert.deepEqual(resetDuringReview, {
      review: null,
      panelHidden: true,
      result: null,
      moveLog: [],
      pieces: 32,
      squares: 64,
      rows: 0,
      reviewBtnHidden: true,
      sameFirstSquare: true,
    });
    return {
      summary: review.summary,
      qualities: review.qualities,
      bestSan: review.bestSans[3],
      navigation: [atPly1.ply, atEnd.ply, afterKey],
    };
  });

  await check('perf-bot-turn-and-long-tasks', async () => {
    await page.locator('#difficultyGroup button[data-difficulty="mudah"]').click();
    await page.waitForTimeout(60);
    await page.evaluate(() => window.__gambitDebug.startNewGame('w'));
    await page.waitForTimeout(60);
    const data = await page.evaluate(async () => {
      const d = window.__gambitDebug;
      window.__longTasks.length = 0;
      window.__audioEvents.length = 0;
      const start = performance.now();
      d.makeHumanMove('d2', 'd4');
      const deadline = start + 30000;
      while (performance.now() < deadline) {
        if (d.state.moveLog.length >= 2 && !d.state.engineBusy) break;
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
      const totalMs = performance.now() - start;
      await new Promise((resolve) => setTimeout(resolve, 120));
      return {
        totalMs: Math.round(totalMs),
        moveLog: d.state.moveLog.map((move) => move.san),
        engineBusy: d.state.engineBusy,
        longTasks: window.__longTasks.slice(),
        maxLongTask: window.__longTasks.length ? Math.max(...window.__longTasks) : 0,
        statusTitle: document.getElementById('statusTitle').textContent.trim(),
        engineStatus: document.getElementById('engineStatusText').textContent.trim(),
        engineDepth: document.getElementById('engineDepth').textContent.trim(),
        enginePv: document.getElementById('enginePv').textContent.trim(),
        audioEvents: window.__audioEvents.slice(),
        audioErrors: window.__audioErrors.slice(),
      };
    });
    assert.equal(data.moveLog.length, 2, `bot tidak membalas: ${JSON.stringify(data.moveLog)}`);
    assert.equal(data.moveLog[0], 'd4');
    assert.equal(data.engineBusy, false);
    assert.equal(data.statusTitle, 'Giliranmu');
    assert.equal(data.engineStatus, 'Siap');
    assert.ok(Number(data.engineDepth) > 0, `depth engine tidak terisi: ${data.engineDepth}`);
    assert.ok(data.enginePv.length > 0, 'PV engine kosong');
    assert.deepEqual(data.audioErrors, []);
    assert.equal(data.audioEvents.length, 2);
    assertAudio(data.audioEvents, 'move');
    assert.ok(data.totalMs < 6000, `giliran bot terlalu lama: ${data.totalMs}ms`);
    assert.ok(data.maxLongTask <= 500, `long task terlalu panjang: ${data.maxLongTask}ms (${JSON.stringify(data.longTasks)})`);
    report.perf.botTurn = {
      totalMs: data.totalMs,
      longTasks: data.longTasks,
      maxLongTask: data.maxLongTask,
      reply: data.moveLog[1],
    };
    return report.perf.botTurn;
  });

  await check('mobile-layout-no-overflow', async () => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(300);
    const data = await page.evaluate(() => {
      const board = document.getElementById('board').getBoundingClientRect();
      const frame = document.querySelector('.board-frame').getBoundingClientRect();
      return {
        innerWidth: window.innerWidth,
        scrollWidth: document.documentElement.scrollWidth,
        overflowX: document.documentElement.scrollWidth > window.innerWidth + 1,
        boardWidth: Math.round(board.width),
        boardHeight: Math.round(board.height),
        frameLeft: Math.round(frame.left),
        frameRight: Math.round(frame.right),
      };
    });
    assert.equal(data.overflowX, false);
    assert.ok(data.boardWidth >= 280, `papan terlalu sempit: ${data.boardWidth}px`);
    assert.ok(Math.abs(data.boardWidth - data.boardHeight) <= 2, 'papan tidak persegi');
    assert.ok(data.frameLeft >= 0 && data.frameRight <= data.innerWidth + 1, 'board-frame keluar layar');
    await page.screenshot({ path: path.join(OUT_DIR, 'mobile.png'), fullPage: false });
    return data;
  });

  await check('no-runtime-or-network-errors', async () => {
    assert.deepEqual(report.errors.pageErrors, []);
    assert.deepEqual(report.errors.consoleErrors, []);
    assert.deepEqual(report.errors.failedRequests, []);
    assert.deepEqual(report.errors.httpErrors, []);
    return { all: 0 };
  });
}

try {
  await main();
  console.log(`\nALL ${passed} CHECKS PASSED`);
} catch (error) {
  report.failure = {
    step: currentStep,
    message: error && error.message ? error.message : String(error),
    stack: error && error.stack ? error.stack : null,
  };
  process.exitCode = 1;
  console.error(`\nFAIL [${currentStep}]: ${error && error.stack ? error.stack : error}`);
  if (page) {
    try {
      await page.screenshot({ path: path.join(OUT_DIR, 'failure.png'), fullPage: true });
    } catch (_) {}
  }
} finally {
  report.finishedAt = new Date().toISOString();
  report.passed = passed;
  try {
    fs.writeFileSync(path.join(OUT_DIR, 'report.json'), JSON.stringify(report, null, 2));
  } catch (error) {
    console.error('Gagal menulis report.json:', error);
  }
  if (browser) await browser.close().catch(() => {});
  if (server) await new Promise((resolve) => server.close(resolve));
}
