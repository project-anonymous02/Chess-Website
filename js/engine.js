/**
 * UCI bridge for Stockfish.js 19 (lite single-threaded WASM build).
 * Runs the engine inside a Web Worker and exposes a tiny promise-based API.
 */

const UCI_MOVE_RE = /^([a-h][1-8])([a-h][1-8])([qrbn])?$/;

export function parseUciMove(uci) {
  if (!uci || uci === '(none)') return null;
  const match = UCI_MOVE_RE.exec(uci);
  if (!match) return null;
  return {
    from: match[1],
    to: match[2],
    promotion: match[3] || undefined,
  };
}

function parseInfoLine(line) {
  const tokens = line.slice(5).trim().split(/\s+/);
  const info = {
    depth: null,
    seldepth: null,
    nodes: null,
    nps: null,
    time: null,
    score: null,
    pv: [],
    multipv: null,
  };

  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    if (token === 'depth') {
      info.depth = Number(tokens[++i]);
    } else if (token === 'seldepth') {
      info.seldepth = Number(tokens[++i]);
    } else if (token === 'multipv') {
      info.multipv = Number(tokens[++i]);
    } else if (token === 'nodes') {
      info.nodes = Number(tokens[++i]);
    } else if (token === 'nps') {
      info.nps = Number(tokens[++i]);
    } else if (token === 'time') {
      info.time = Number(tokens[++i]);
    } else if (token === 'score') {
      const kind = tokens[++i];
      const value = Number(tokens[++i]);
      if (kind === 'cp') info.score = { type: 'cp', value };
      else if (kind === 'mate') info.score = { type: 'mate', value };
    } else if (token === 'pv') {
      info.pv = tokens.slice(i + 1).filter((m) => UCI_MOVE_RE.test(m));
      break;
    } else if (token === 'string') {
      break;
    }
  }

  if (info.multipv !== null && info.multipv !== 1) return null;
  if (!info.score && info.pv.length === 0) return null;
  return info;
}

export class StockfishEngine {
  constructor(url) {
    this.url = url;
    this.worker = null;
    this.ready = false;
    this._waiters = [];
    this._search = null;
    this._searchOnInfo = null;
    this._ignoreBestmove = 0;
  }

  async init() {
    if (this.ready && this.worker) return;
    this.destroy();

    this.worker = new Worker(this.url);
    this.worker.addEventListener('message', (event) => this._handleMessage(event.data));
    this.worker.addEventListener('error', (event) => {
      const message = event && event.message ? event.message : 'Gagal memuat Stockfish';
      this._fail(new Error(message));
    });
    this.worker.addEventListener('messageerror', () => {
      this._fail(new Error('Pesan engine tidak dapat dibaca'));
    });

    await this._waitFor(/^uciok\b/, () => this.send('uci'), 20000, 'Engine tidak merespons perintah UCI');
    this.send('setoption name Hash value 32');
    this.send('setoption name Threads value 1');
    await this._waitFor(/^readyok\b/, () => this.send('isready'), 20000, 'Engine gagal bersiap');
    this.ready = true;
  }

  send(command) {
    if (this.worker) this.worker.postMessage(command);
  }

  newGame() {
    if (!this.ready || !this.worker) return;
    this.cancel();
    this.send('ucinewgame');
    this.send('isready');
  }

  cancel() {
    if (!this._search) return;
    const search = this._search;
    this._search = null;
    this._searchOnInfo = null;
    this._ignoreBestmove += 1;
    this.send('stop');
    search.resolve(null);
  }

  search({ fen, skill, depth, movetime, onInfo }) {
    if (!this.ready || !this.worker) {
      return Promise.reject(new Error('Engine belum siap'));
    }
    if (this._search) this.cancel();

    return new Promise((resolve, reject) => {
      this._search = { resolve, reject };
      this._searchOnInfo = typeof onInfo === 'function' ? onInfo : null;
      const safeSkill = Math.max(0, Math.min(20, Number(skill) || 0));
      this.send('setoption name Skill Level value ' + safeSkill);
      this.send('position fen ' + fen);
      const go = ['go'];
      if (depth) go.push('depth', String(depth));
      if (movetime) go.push('movetime', String(movetime));
      this.send(go.join(' '));
    });
  }

  destroy() {
    if (this._search) {
      const search = this._search;
      this._search = null;
      this._searchOnInfo = null;
      search.resolve(null);
    }
    this._rejectWaiters(new Error('Engine ditutup'));
    if (this.worker) {
      try { this.worker.terminate(); } catch (_) { /* ignore */ }
      this.worker = null;
    }
    this.ready = false;
    this._ignoreBestmove = 0;
  }

  _fail(error) {
    this.ready = false;
    this._rejectWaiters(error);
    if (this._search) {
      const search = this._search;
      this._search = null;
      this._searchOnInfo = null;
      search.reject(error);
    }
  }

  _rejectWaiters(error) {
    const waiters = this._waiters.splice(0);
    for (const waiter of waiters) {
      clearTimeout(waiter.timer);
      waiter.reject(error);
    }
  }

  _waitFor(regex, trigger, timeoutMs, errorMessage) {
    return new Promise((resolve, reject) => {
      const waiter = { regex, resolve, reject, timer: null };
      waiter.timer = setTimeout(() => {
        const index = this._waiters.indexOf(waiter);
        if (index >= 0) this._waiters.splice(index, 1);
        reject(new Error(errorMessage));
      }, timeoutMs);
      this._waiters.push(waiter);
      try {
        trigger();
      } catch (error) {
        clearTimeout(waiter.timer);
        const index = this._waiters.indexOf(waiter);
        if (index >= 0) this._waiters.splice(index, 1);
        reject(error);
      }
    });
  }

  _handleMessage(data) {
    const text = typeof data === 'string' ? data : (data && data.data != null ? String(data.data) : String(data));
    for (const rawLine of text.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (line) this._handleLine(line);
    }
  }

  _handleLine(line) {
    for (let i = this._waiters.length - 1; i >= 0; i--) {
      const waiter = this._waiters[i];
      if (waiter.regex.test(line)) {
        clearTimeout(waiter.timer);
        this._waiters.splice(i, 1);
        waiter.resolve(line);
      }
    }

    if (line.startsWith('info')) {
      if (this._searchOnInfo) {
        const info = parseInfoLine(line);
        if (info) {
          try { this._searchOnInfo(info); } catch (_) { /* ignore listener errors */ }
        }
      }
      return;
    }

    if (line.startsWith('bestmove')) {
      if (this._ignoreBestmove > 0) {
        this._ignoreBestmove -= 1;
        return;
      }
      const search = this._search;
      if (search) {
        this._search = null;
        this._searchOnInfo = null;
        const tokens = line.split(/\s+/);
        search.resolve(parseUciMove(tokens[1]));
      }
    }
  }
}
