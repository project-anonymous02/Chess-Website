import { Chess } from '../vendor/chess.js';
import { StockfishEngine } from './engine.js';

const FILES = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
const PIECE_VALUE = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
const PIECE_NAME = { p: 'Bidak', n: 'Kuda', b: 'Gajah', r: 'Benteng', q: 'Ratu', k: 'Raja' };
const ENGINE_URL = new URL('../engine/stockfish-19-lite-single.js', import.meta.url).href;
const PREFS_KEY = 'gambit-preferences-v1';
const SOUND_URLS = {
  move: new URL('../audio/chess-move.mp3', import.meta.url).href,
  capture: new URL('../audio/chess-capture.mp3', import.meta.url).href,
};

const DIFFICULTIES = {
  mudah: { label: 'Pemula', skill: 0, depth: 1, movetime: 80, random: 0.4 },
  sedang: { label: 'Menengah', skill: 1, depth: 2, movetime: 140, random: 0.2 },
  sulit: { label: 'Mahir', skill: 6, depth: 5, movetime: 400, random: 0.06 },
  ahli: { label: 'Ahli', skill: 14, depth: 9, movetime: 900, random: 0 },
};

const REVIEW_DEPTH = 7;
const REVIEW_MOVETIME = 90;
const REVIEW_META = {
  best: { label: 'Terbaik', mark: '★' },
  good: { label: 'Baik', mark: '✓' },
  inaccuracy: { label: 'Kurang Tepat', mark: '?!' },
  mistake: { label: 'Kesalahan', mark: '?' },
  blunder: { label: 'Blunder', mark: '??' },
};
const REVIEW_ORDER = ['best', 'good', 'inaccuracy', 'mistake', 'blunder'];

const state = {
  game: new Chess(),
  humanColor: 'w',
  orientation: 'w',
  difficulty: 'sedang',
  soundOn: true,
  selected: null,
  legalMoves: new Map(),
  lastMove: null,
  hoverSquare: null,
  dragging: null,
  result: null,
  engineBusy: false,
  engineReady: false,
  engineLoading: true,
  engineError: null,
  engineInitPromise: null,
  evalCp: 0,
  evalMate: null,
  engineInfo: { depth: 0, nodes: 0, pv: [] },
  generation: 0,
  pendingPromotion: null,
  inputLocked: false,
  moveLog: [],
  review: null,
};

const engine = new StockfishEngine(ENGINE_URL);

const byId = (id) => document.getElementById(id);
const els = {
  board: byId('board'),
  dragLayer: byId('dragLayer'),
  toast: byId('toast'),
  opponentCard: byId('opponentCard'),
  playerCard: byId('playerCard'),
  opponentCaptured: byId('opponentCaptured'),
  playerCaptured: byId('playerCaptured'),
  opponentMaterial: byId('opponentMaterial'),
  playerMaterial: byId('playerMaterial'),
  opponentLevelLabel: byId('opponentLevelLabel'),
  playerColorLabel: byId('playerColorLabel'),
  evalBar: byId('evalBar'),
  evalFill: byId('evalFill'),
  evalScore: byId('evalScore'),
  statusPanel: document.querySelector('.status-panel'),
  statusTitle: byId('statusTitle'),
  statusDetail: byId('statusDetail'),
  engineDot: byId('engineDot'),
  engineStatusText: byId('engineStatusText'),
  engineDepth: byId('engineDepth'),
  engineNodes: byId('engineNodes'),
  engineEval: byId('engineEval'),
  enginePv: byId('enginePv'),
  engineRetryBtn: byId('engineRetryBtn'),
  moveList: byId('moveList'),
  moveCount: byId('moveCount'),
  difficultyGroup: byId('difficultyGroup'),
  levelNote: byId('levelNote'),
  sideGroup: byId('sideGroup'),
  newGameBtn: byId('newGameBtn'),
  undoBtn: byId('undoBtn'),
  resignBtn: byId('resignBtn'),
  copyPgnBtn: byId('copyPgnBtn'),
  copyFenBtn: byId('copyFenBtn'),
  flipBtn: byId('flipBtn'),
  soundBtn: byId('soundBtn'),
  promotionDialog: byId('promotionDialog'),
  promotionChoices: byId('promotionChoices'),
  promoCancel: byId('promoCancel'),
  gameOverDialog: byId('gameOverDialog'),
  gameOverTitle: byId('gameOverTitle'),
  gameOverDetail: byId('gameOverDetail'),
  gameOverMoves: byId('gameOverMoves'),
  gameOverEmblem: byId('gameOverEmblem'),
  gameOverAgain: byId('gameOverAgain'),
  gameOverClose: byId('gameOverClose'),
  gameOverReview: byId('gameOverReview'),
  reviewBtn: byId('reviewBtn'),
  reviewPanel: byId('reviewPanel'),
  reviewStatus: byId('reviewStatus'),
  reviewSummary: byId('reviewSummary'),
  reviewCurrent: byId('reviewCurrent'),
  reviewPly: byId('reviewPly'),
  reviewPrev: byId('reviewPrev'),
  reviewNext: byId('reviewNext'),
  reviewExit: byId('reviewExit'),
  confirmDialog: byId('confirmDialog'),
  confirmTitle: byId('confirmTitle'),
  confirmMessage: byId('confirmMessage'),
  confirmOk: byId('confirmOk'),
  confirmCancel: byId('confirmCancel'),
};

let dragCtx = null;
let confirmAction = null;
let toastTimer = null;
let audioCtx = null;
let moveScrollRaf = 0;

const boardView = {
  orientation: null,
  cells: new Map(),
  order: [],
};

const moveListView = {
  plies: -1,
  latestEl: null,
  lastRow: null,
};

const capturedView = {
  human: '',
  engine: '',
};

const soundAssets = {
  move: { url: SOUND_URLS.move, raw: null, buffer: null, loading: null, audio: null },
  capture: { url: SOUND_URLS.capture, raw: null, buffer: null, loading: null, audio: null },
};

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

function currentDifficulty() {
  return DIFFICULTIES[state.difficulty] || DIFFICULTIES.sedang;
}

function colorName(color) {
  return color === 'w' ? 'Putih' : 'Hitam';
}

function pieceImage(color, type) {
  return './pieces/' + color + type.toUpperCase() + '.svg';
}

function canHumanMoveNow() {
  return (
    !state.result &&
    !state.review &&
    !state.engineBusy &&
    !state.pendingPromotion &&
    !state.inputLocked &&
    state.game.turn() === state.humanColor
  );
}

function viewGame() {
  return state.review ? state.review.game : state.game;
}

function formatNodes(n) {
  if (n == null) return '—';
  if (n < 1000) return String(n);
  if (n < 1000000) return (n / 1000).toFixed(1).replace(/\.0$/, '') + 'k';
  return (n / 1000000).toFixed(2).replace(/\.?0+$/, '') + 'M';
}

function formatEval(cp = state.evalCp, mate = state.evalMate) {
  if (mate != null) {
    const n = Math.abs(mate);
    return (mate > 0 ? '+M' : '-M') + n;
  }
  const pawns = cp / 100;
  let text = pawns.toFixed(2);
  if (text === '-0.00') text = '0.00';
  return (cp > 0 ? '+' : '') + text;
}

function toast(message) {
  if (!els.toast) return;
  els.toast.textContent = message;
  els.toast.classList.add('is-visible');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => els.toast.classList.remove('is-visible'), 2200);
}

/* ------------------------------------------------------------------ */
/* Preferences                                                         */
/* ------------------------------------------------------------------ */

function loadPreferences() {
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (!raw) return;
    const saved = JSON.parse(raw);
    if (saved && typeof saved === 'object') {
      if (saved.difficulty && DIFFICULTIES[saved.difficulty]) state.difficulty = saved.difficulty;
      if (saved.humanColor === 'w' || saved.humanColor === 'b') state.humanColor = saved.humanColor;
      if (typeof saved.soundOn === 'boolean') state.soundOn = saved.soundOn;
    }
  } catch (_) {
    /* storage can be unavailable */
  }
  state.orientation = state.humanColor;
}

function savePreferences() {
  try {
    localStorage.setItem(
      PREFS_KEY,
      JSON.stringify({
        difficulty: state.difficulty,
        humanColor: state.humanColor,
        soundOn: state.soundOn,
      })
    );
  } catch (_) {
    /* ignore */
  }
}

/* ------------------------------------------------------------------ */
/* Geometry                                                            */
/* ------------------------------------------------------------------ */

function displayCoords(square) {
  const fileIdx = FILES.indexOf(square[0]);
  const rankIdx = 8 - Number(square[1]);
  if (state.orientation === 'w') return { col: fileIdx, row: rankIdx };
  return { col: 7 - fileIdx, row: 7 - rankIdx };
}

function squareRect(square) {
  const rect = els.board.getBoundingClientRect();
  const cellW = rect.width / 8;
  const cellH = rect.height / 8;
  const { col, row } = displayCoords(square);
  return {
    left: rect.left + col * cellW,
    top: rect.top + row * cellH,
    width: cellW,
    height: cellH,
  };
}

function squareFromPoint(clientX, clientY) {
  const rect = els.board.getBoundingClientRect();
  if (!rect.width || !rect.height) return null;
  if (clientX < rect.left || clientX >= rect.right || clientY < rect.top || clientY >= rect.bottom) {
    return null;
  }
  const cellW = rect.width / 8;
  const cellH = rect.height / 8;
  const col = Math.min(7, Math.max(0, Math.floor((clientX - rect.left) / cellW)));
  const row = Math.min(7, Math.max(0, Math.floor((clientY - rect.top) / cellH)));
  let fileIdx;
  let rankIdx;
  if (state.orientation === 'w') {
    fileIdx = col;
    rankIdx = row;
  } else {
    fileIdx = 7 - col;
    rankIdx = 7 - row;
  }
  return FILES[fileIdx] + (8 - rankIdx);
}

/* ------------------------------------------------------------------ */
/* Rendering                                                           */
/* ------------------------------------------------------------------ */

function buildBoardStructure() {
  const fragment = document.createDocumentFragment();
  const oriented = state.orientation === 'w';
  boardView.cells.clear();
  boardView.order = [];

  for (let displayRow = 0; displayRow < 8; displayRow++) {
    for (let displayCol = 0; displayCol < 8; displayCol++) {
      const boardRow = oriented ? displayRow : 7 - displayRow;
      const boardCol = oriented ? displayCol : 7 - displayCol;
      const square = FILES[boardCol] + (8 - boardRow);
      const isLight = (boardCol + (8 - boardRow)) % 2 === 0;

      const squareEl = document.createElement('div');
      squareEl.className = 'square ' + (isLight ? 'light' : 'dark');
      squareEl.dataset.square = square;
      squareEl.setAttribute('role', 'gridcell');
      squareEl.setAttribute('aria-label', square + ', kosong');
      squareEl.dataset.piece = '';

      if (displayRow === 7) {
        const fileLabel = document.createElement('span');
        fileLabel.className = 'coord coord-file';
        fileLabel.textContent = square[0];
        squareEl.appendChild(fileLabel);
      }
      if (displayCol === 0) {
        const rankLabel = document.createElement('span');
        rankLabel.className = 'coord coord-rank';
        rankLabel.textContent = square[1];
        squareEl.appendChild(rankLabel);
      }

      boardView.cells.set(square, squareEl);
      boardView.order.push(squareEl);
      fragment.appendChild(squareEl);
    }
  }

  boardView.orientation = state.orientation;
  els.board.replaceChildren(fragment);
}

function syncBoardPieces() {
  const board = viewGame().board();
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const square = FILES[c] + (8 - r);
      const piece = board[r][c];
      const squareEl = boardView.cells.get(square);
      const key = piece ? piece.color + piece.type : '';
      if (squareEl.dataset.piece === key) continue;

      squareEl.dataset.piece = key;
      squareEl.classList.toggle('occupied', !!piece);
      squareEl.classList.toggle('has-w', !!piece && piece.color === 'w');
      squareEl.classList.toggle('has-b', !!piece && piece.color === 'b');

      let img = squareEl.querySelector('.piece');
      if (piece) {
        if (!img) {
          img = document.createElement('img');
          img.className = 'piece';
          img.draggable = false;
          squareEl.insertBefore(img, squareEl.firstChild);
        }
        img.src = pieceImage(piece.color, piece.type);
        img.alt = colorName(piece.color) + ' ' + PIECE_NAME[piece.type];
        img.dataset.color = piece.color;
        img.dataset.type = piece.type;
      } else if (img) {
        img.remove();
      }

      squareEl.setAttribute(
        'aria-label',
        square + (piece ? ', ' + colorName(piece.color) + ' ' + PIECE_NAME[piece.type] : ', kosong')
      );
    }
  }
}

function renderBoard(forceStructure) {
  if (forceStructure || boardView.orientation !== state.orientation || boardView.cells.size !== 64) {
    buildBoardStructure();
  }
  syncBoardPieces();
  updateHighlights();
}

function findKingSquare(color) {
  const board = viewGame().board();
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const piece = board[r][c];
      if (piece && piece.type === 'k' && piece.color === color) {
        return FILES[c] + (8 - r);
      }
    }
  }
  return null;
}

function updateHighlights() {
  const squares = boardView.order.length ? boardView.order : els.board.querySelectorAll('.square');
  const game = viewGame();
  const inCheck = game.inCheck();
  const checkSquare = inCheck ? findKingSquare(game.turn()) : null;
  const review = state.review;
  const last = review ? (review.ply > 0 ? review.moves[review.ply - 1] : null) : state.lastMove;

  squares.forEach((squareEl) => {
    const name = squareEl.dataset.square;
    const legalMove = state.legalMoves.get(name);
    squareEl.classList.toggle('is-selected', state.selected === name);
    squareEl.classList.toggle('is-last', !!last && (last.from === name || last.to === name));
    squareEl.classList.toggle('is-check', checkSquare === name);
    squareEl.classList.toggle('is-legal', !!legalMove);
    squareEl.classList.toggle('is-capture', !!legalMove && !!legalMove.captured);
    squareEl.classList.toggle('is-hover', state.hoverSquare === name);
    squareEl.classList.toggle('is-origin', state.dragging === name);
  });
}

function setHoverSquare(square) {
  if (state.hoverSquare === square) return;
  if (state.hoverSquare) {
    const previous = boardView.cells.get(state.hoverSquare);
    if (previous) previous.classList.remove('is-hover');
  }
  state.hoverSquare = square;
  if (square) {
    const next = boardView.cells.get(square);
    if (next) next.classList.add('is-hover');
  }
}

function createMoveRow(pairIndex, whiteSan, blackSan) {
  const row = document.createElement('div');
  row.className = 'move-row';

  const num = document.createElement('span');
  num.className = 'move-num';
  num.textContent = String(pairIndex + 1) + '.';

  const white = document.createElement('span');
  white.className = 'move-san';
  white.textContent = whiteSan || '';

  const black = document.createElement('span');
  black.className = 'move-san';
  black.textContent = blackSan || '';

  row.append(num, white, black);
  return row;
}

function scheduleMoveListScroll() {
  if (moveListView.plies <= 10 || moveScrollRaf) return;
  moveScrollRaf = requestAnimationFrame(() => {
    moveScrollRaf = requestAnimationFrame(() => {
      moveScrollRaf = 0;
      els.moveList.scrollTop = 1e9;
    });
  });
}

function rebuildMoveList(moves) {
  els.moveList.replaceChildren();
  const fragment = document.createDocumentFragment();
  const latestIndex = moves.length - 1;
  let latestEl = null;
  let lastRow = null;
  let lastBlackEl = null;

  for (let i = 0; i < moves.length; i += 2) {
    const row = createMoveRow(i / 2, moves[i].san, moves[i + 1] ? moves[i + 1].san : '');
    fragment.appendChild(row);
    lastRow = row;
    lastBlackEl = row.children[2];
    if (i === latestIndex) latestEl = row.children[1];
    else if (i + 1 === latestIndex) latestEl = row.children[2];
  }

  els.moveList.appendChild(fragment);
  if (latestEl) latestEl.classList.add('is-latest');
  moveListView.plies = moves.length;
  moveListView.latestEl = latestEl;
  moveListView.lastRow = lastRow;
  moveListView.lastBlackEl = lastBlackEl;
  scheduleMoveListScroll();
}

function appendMoveToList(san, plyIndex) {
  if (moveListView.plies === 0) {
    els.moveList.replaceChildren();
  } else if (moveListView.latestEl) {
    moveListView.latestEl.classList.remove('is-latest');
  }

  let sanEl;
  if (plyIndex % 2 === 0) {
    const row = createMoveRow(plyIndex / 2, san, '');
    els.moveList.appendChild(row);
    moveListView.lastRow = row;
    moveListView.lastBlackEl = row.children[2];
    sanEl = row.children[1];
  } else {
    const row = moveListView.lastRow;
    if (!row || !row.isConnected) return false;
    sanEl = row.children[2];
    sanEl.textContent = san;
  }

  sanEl.classList.add('is-latest');
  moveListView.latestEl = sanEl;
  moveListView.plies = plyIndex + 1;
  scheduleMoveListScroll();
  return true;
}

function updateMoveList() {
  const moves = state.moveLog;
  const count = moves.length;
  els.moveCount.textContent = String(count);

  if (count === 0) {
    if (moveListView.plies !== 0) {
      els.moveList.replaceChildren();
      const empty = document.createElement('div');
      empty.className = 'move-empty';
      const strong = document.createElement('strong');
      strong.textContent = 'Belum ada langkah';
      const hint = document.createElement('span');
      hint.textContent = 'Geser atau klik bidak untuk memulai.';
      empty.append(strong, hint);
      els.moveList.appendChild(empty);
      moveListView.plies = 0;
      moveListView.latestEl = null;
      moveListView.lastRow = null;
      moveListView.lastBlackEl = null;
    }
    return;
  }

  if (moveListView.plies >= 0 && count === moveListView.plies + 1) {
    if (appendMoveToList(moves[count - 1].san, count - 1)) return;
  }
  rebuildMoveList(moves);
}

function renderCapturedPieces(container, items) {
  container.replaceChildren();
  for (const item of items) {
    const img = document.createElement('img');
    img.src = pieceImage(item.color, item.type);
    img.alt = colorName(item.color) + ' ' + PIECE_NAME[item.type];
    img.draggable = false;
    container.appendChild(img);
  }
}

function updateCaptured() {
  const startCounts = { p: 8, n: 2, b: 2, r: 2, q: 1 };
  const counts = {
    w: { p: 0, n: 0, b: 0, r: 0, q: 0 },
    b: { p: 0, n: 0, b: 0, r: 0, q: 0 },
  };

  for (const row of viewGame().board()) {
    for (const piece of row) {
      if (piece && piece.type !== 'k') counts[piece.color][piece.type] += 1;
    }
  }

  const missing = { w: [], b: [] };
  for (const color of ['w', 'b']) {
    for (const type of ['q', 'r', 'b', 'n', 'p']) {
      const count = Math.max(0, startCounts[type] - counts[color][type]);
      for (let i = 0; i < count; i++) missing[color].push(type);
    }
  }

  const humanColor = state.humanColor;
  const engineColor = humanColor === 'w' ? 'b' : 'w';
  const capturedByHuman = missing[engineColor].map((type) => ({ color: engineColor, type }));
  const capturedByEngine = missing[humanColor].map((type) => ({ color: humanColor, type }));

  const humanSig = capturedByHuman.map((item) => item.color + item.type).join(',');
  const engineSig = capturedByEngine.map((item) => item.color + item.type).join(',');
  if (humanSig !== capturedView.human) {
    renderCapturedPieces(els.playerCaptured, capturedByHuman);
    capturedView.human = humanSig;
  }
  if (engineSig !== capturedView.engine) {
    renderCapturedPieces(els.opponentCaptured, capturedByEngine);
    capturedView.engine = engineSig;
  }

  const humanValue = capturedByHuman.reduce((sum, item) => sum + PIECE_VALUE[item.type], 0);
  const engineValue = capturedByEngine.reduce((sum, item) => sum + PIECE_VALUE[item.type], 0);
  const diff = humanValue - engineValue;
  const humanText = diff > 0 ? '+' + diff : '';
  const engineText = diff < 0 ? '+' + -diff : '';
  if (els.playerMaterial.textContent !== humanText) els.playerMaterial.textContent = humanText;
  if (els.opponentMaterial.textContent !== engineText) els.opponentMaterial.textContent = engineText;
}

function renderEval() {
  const showEval = !state.engineLoading && !state.engineError;
  let cp = state.evalCp;
  let mate = state.evalMate;
  let available = showEval;
  if (state.review) {
    const entry = state.review.analysis[state.review.ply];
    if (entry && entry.white) {
      cp = entry.white.cp ?? 0;
      mate = entry.white.mate;
    } else {
      available = false;
    }
  }
  const probability = mate != null ? (mate > 0 ? 1 : 0) : 1 / (1 + Math.exp(-0.00368208 * cp));
  const clamped = Math.min(0.96, Math.max(0.04, probability));
  els.evalFill.style.height = (clamped * 100).toFixed(1) + '%';
  els.evalBar.classList.toggle('is-flipped', state.orientation === 'b');
  els.evalScore.textContent = available ? formatEval(cp, mate) : '—';
  els.engineEval.textContent = showEval ? formatEval() : '—';
}

function updateStatus() {
  if (state.review) {
    const review = state.review;
    const move = review.ply > 0 ? review.moves[review.ply - 1] : null;
    const result = review.ply > 0 ? review.results[review.ply - 1] : null;
    let detail = 'Posisi awal. Tekan Berikutnya atau klik langkah untuk menelusuri.';
    if (move) {
      detail = 'Langkah ' + review.ply + ' dari ' + review.total + ' · ' + move.san;
      if (result) detail += ' · ' + REVIEW_META[result.quality].label;
      else if (review.status === 'analyzing') detail += ' · menganalisis…';
    }
    els.statusTitle.textContent = 'Review Game';
    els.statusDetail.textContent = detail;
    els.statusPanel.classList.remove('is-thinking');
    els.statusPanel.classList.add('is-over');
    return;
  }
  const game = state.game;
  const humanTurn = game.turn() === state.humanColor;
  let title = 'Giliranmu';
  let detail = 'Kamu bermain ' + colorName(state.humanColor) + '.';
  let mode = 'play';

  if (state.result) {
    title = state.result.title;
    detail = state.result.detail;
    mode = 'over';
  } else if (!humanTurn) {
    if (state.engineError) {
      title = 'Mesin tidak tersedia';
      detail = 'Klik "Coba muat ulang mesin" untuk memuat Stockfish.';
    } else if (state.engineLoading || !state.engineReady) {
      title = 'Memuat Stockfish 19 Lite…';
      detail = 'Menyiapkan mesin catur di browser.';
    } else {
      title = 'Stockfish sedang berpikir…';
      detail = 'Level ' + currentDifficulty().label + ' · menganalisis posisi.';
    }
    mode = 'thinking';
  } else if (game.inCheck()) {
    title = 'Skak! Giliranmu';
    detail = 'Raja kamu sedang diserang — selamatkan!';
  }

  els.statusTitle.textContent = title;
  els.statusDetail.textContent = detail;
  els.statusPanel.classList.toggle('is-thinking', mode === 'thinking');
  els.statusPanel.classList.toggle('is-over', mode === 'over');
}

function updateTurnCards() {
  const game = state.game;
  const humanTurn = game.turn() === state.humanColor && !state.result;
  els.playerCard.classList.toggle('is-active', humanTurn);
  els.opponentCard.classList.toggle('is-active', !humanTurn && !state.result);
  els.opponentCard.classList.toggle('is-thinking', state.engineBusy);
  const canClick = !state.result && !state.engineBusy;
  els.board.classList.toggle('turn-w', canClick && game.turn() === 'w');
  els.board.classList.toggle('turn-b', canClick && game.turn() === 'b');
}

function updateControls() {
  const hasMoves = state.moveLog.length > 0;
  const reviewing = !!state.review;
  els.undoBtn.disabled = reviewing || !hasMoves || !!state.pendingPromotion;
  els.resignBtn.disabled = reviewing || !!state.result;
  els.reviewBtn.hidden = !state.result || reviewing;
  els.reviewBtn.disabled = !hasMoves;
}

function updateEnginePanel() {
  els.engineDot.classList.remove('is-ready', 'is-loading', 'is-error');
  els.engineRetryBtn.hidden = true;

  if (state.engineError) {
    els.engineDot.classList.add('is-error');
    els.engineStatusText.textContent = 'Gagal dimuat';
    els.engineDepth.textContent = '—';
    els.engineNodes.textContent = '—';
    els.enginePv.textContent = state.engineError;
    els.engineRetryBtn.hidden = false;
    return;
  }

  if (state.engineLoading || !state.engineReady) {
    els.engineDot.classList.add('is-loading');
    els.engineStatusText.textContent = 'Memuat mesin…';
    els.engineDepth.textContent = '—';
    els.engineNodes.textContent = '—';
    els.enginePv.textContent = '—';
    return;
  }

  els.engineDot.classList.add('is-ready');
  els.engineStatusText.textContent = state.engineBusy ? 'Menganalisis…' : 'Siap';
  els.engineDepth.textContent = state.engineInfo.depth ? String(state.engineInfo.depth) : '—';
  els.engineNodes.textContent =
    state.engineInfo.nodes != null ? formatNodes(state.engineInfo.nodes) : '—';
  els.enginePv.textContent = state.engineInfo.pv.length ? state.engineInfo.pv.join(' ') : '—';
}

function updateSettingsUI() {
  const cfg = currentDifficulty();
  els.difficultyGroup.querySelectorAll('button[data-difficulty]').forEach((btn) => {
    const active = btn.dataset.difficulty === state.difficulty;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-pressed', String(active));
  });
  els.sideGroup.querySelectorAll('button[data-color]').forEach((btn) => {
    const active = btn.dataset.color === state.humanColor;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-pressed', String(active));
  });
  els.soundBtn.textContent = state.soundOn ? 'Suara: On' : 'Suara: Off';
  els.soundBtn.setAttribute('aria-pressed', String(state.soundOn));
  els.opponentLevelLabel.textContent = 'Level ' + cfg.label;
  els.playerColorLabel.textContent = colorName(state.humanColor);
  els.levelNote.textContent =
    'Skill ' + cfg.skill + ' · Depth ' + cfg.depth + ' · ' + cfg.movetime + ' ms';
}

function renderAll() {
  renderBoard();
  updateMoveList();
  updateCaptured();
  updateStatus();
  updateTurnCards();
  updateControls();
  updateEnginePanel();
  updateSettingsUI();
  renderEval();
}

/* ------------------------------------------------------------------ */
/* Engine                                                              */
/* ------------------------------------------------------------------ */

function pvToSan(fen, pvMoves) {
  try {
    const tmp = new Chess(fen);
    const out = [];
    for (const uci of pvMoves.slice(0, 8)) {
      if (!/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(uci)) break;
      const move = tmp.move({
        from: uci.slice(0, 2),
        to: uci.slice(2, 4),
        promotion: uci.length > 4 ? uci[4] : undefined,
      });
      if (!move) break;
      out.push(move.san);
    }
    return out;
  } catch (_) {
    return [];
  }
}

function applyEngineInfo(info, fen, turn) {
  if (info.depth != null && Number.isFinite(info.depth)) state.engineInfo.depth = info.depth;
  if (info.nodes != null && Number.isFinite(info.nodes)) state.engineInfo.nodes = info.nodes;
  if (info.score) {
    const sign = turn === 'w' ? 1 : -1;
    if (info.score.type === 'cp') {
      state.evalCp = info.score.value * sign;
      state.evalMate = null;
    } else if (info.score.type === 'mate') {
      state.evalMate = info.score.value * sign;
    }
  }
  if (info.pv && info.pv.length) {
    state.engineInfo.pv = pvToSan(fen, info.pv);
  }
  updateEnginePanel();
  renderEval();
}

function initEngine() {
  state.engineLoading = true;
  state.engineError = null;
  state.engineReady = false;
  updateEnginePanel();
  updateStatus();

  const promise = (async () => {
    try {
      await engine.init();
      state.engineReady = true;
      state.engineLoading = false;
      updateEnginePanel();
      updateStatus();
      renderEval();
      if (!state.result && state.game.turn() !== state.humanColor && !state.engineBusy) {
        void botMove();
      }
      return true;
    } catch (error) {
      state.engineReady = false;
      state.engineLoading = false;
      state.engineError = error && error.message ? error.message : 'Gagal memuat Stockfish';
      state.engineBusy = false;
      engine.destroy();
      updateEnginePanel();
      updateStatus();
      updateTurnCards();
      renderEval();
      throw error;
    }
  })();
  promise.catch(() => {});
  state.engineInitPromise = promise;
  return promise;
}

async function botMove() {
  if (state.result || state.game.turn() === state.humanColor) return;
  const generation = state.generation;
  state.engineBusy = true;
  state.engineInfo = { depth: 0, nodes: 0, pv: [] };
  updateStatus();
  updateTurnCards();
  updateEnginePanel();

  try {
    await state.engineInitPromise;
  } catch (_) {
    if (generation === state.generation) {
      state.engineBusy = false;
      updateStatus();
      updateTurnCards();
      updateEnginePanel();
    }
    return;
  }

  if (generation !== state.generation || state.result) return;

  const turn = state.game.turn();
  const fen = state.game.fen();
  const cfg = currentDifficulty();
  let best = null;

  let pendingInfo = null;
  let infoTimer = 0;
  let lastInfoAt = 0;
  const stopInfo = () => {
    if (infoTimer) {
      clearTimeout(infoTimer);
      infoTimer = 0;
    }
    pendingInfo = null;
  };
  const flushInfo = () => {
    infoTimer = 0;
    if (generation !== state.generation || state.result || !pendingInfo) return;
    lastInfoAt = performance.now();
    const info = pendingInfo;
    pendingInfo = null;
    applyEngineInfo(info, fen, turn);
  };
  const queueInfo = (info) => {
    if (generation !== state.generation || state.result) return;
    pendingInfo = info;
    if (infoTimer) return;
    const now = performance.now();
    const wait = 110 - (now - lastInfoAt);
    if (wait <= 0) {
      lastInfoAt = now;
      const latest = pendingInfo;
      pendingInfo = null;
      applyEngineInfo(latest, fen, turn);
    } else {
      infoTimer = setTimeout(flushInfo, wait);
    }
  };

  try {
    best = await engine.search({
      fen,
      skill: cfg.skill,
      depth: cfg.depth,
      movetime: cfg.movetime,
      onInfo: queueInfo,
    });
  } catch (error) {
    stopInfo();
    if (generation === state.generation) {
      state.engineBusy = false;
      state.engineReady = false;
      state.engineLoading = false;
      state.engineError = error && error.message ? error.message : 'Mesin mengalami gangguan';
      engine.destroy();
      updateEnginePanel();
      updateStatus();
      updateTurnCards();
      toast('Mesin mengalami gangguan. Klik "Coba muat ulang mesin".');
    }
    return;
  }

  if (infoTimer) {
    clearTimeout(infoTimer);
    infoTimer = 0;
  }
  if (pendingInfo && generation === state.generation && !state.result) {
    const finalInfo = pendingInfo;
    pendingInfo = null;
    applyEngineInfo(finalInfo, fen, turn);
  }

  if (generation !== state.generation || state.result) return;
  if (!best || state.game.turn() !== turn) {
    if (generation === state.generation) {
      state.engineBusy = false;
      updateStatus();
      updateTurnCards();
      updateEnginePanel();
    }
    return;
  }

  // Level mudah/menengah sesekali memilih langkah legal acak supaya benar-benar ramah pemula.
  if (cfg.random && Math.random() < cfg.random) {
    const legal = state.game.moves({ verbose: true });
    if (legal.length) {
      const pick = legal[Math.floor(Math.random() * legal.length)];
      best = { from: pick.from, to: pick.to, promotion: pick.promotion || undefined };
    }
  }

  let move = null;
  try {
    move = state.game.move({
      from: best.from,
      to: best.to,
      promotion: best.promotion || undefined,
    });
  } catch (_) {
    move = null;
  }

  if (!move) {
    const legal = state.game.moves({ verbose: true });
    if (legal.length) {
      try {
        move = state.game.move({
          from: legal[0].from,
          to: legal[0].to,
          promotion: legal[0].promotion || undefined,
        });
      } catch (_) {
        move = null;
      }
    }
  }

  state.engineBusy = false;

  if (!move) {
    updateStatus();
    updateTurnCards();
    updateEnginePanel();
    return;
  }

  afterMove(move);
}

/* ------------------------------------------------------------------ */
/* Game flow                                                           */
/* ------------------------------------------------------------------ */

function evaluateGameOver() {
  const game = state.game;
  if (game.isCheckmate()) {
    const winner = game.turn() === 'w' ? 'b' : 'w';
    const humanWon = winner === state.humanColor;
    return {
      winner,
      title: humanWon ? 'Skakmat! Kamu menang! 🎉' : 'Skakmat! Stockfish menang',
      detail: humanWon
        ? 'Raja Stockfish tidak punya langkah untuk kabur. Hebat!'
        : 'Rajamu tidak punya langkah untuk kabur. Coba lagi!',
    };
  }
  if (game.isStalemate()) {
    return {
      winner: null,
      title: 'Remis — Stalemate',
      detail: 'Tidak ada langkah legal, tetapi raja tidak sedang diskak.',
    };
  }
  if (game.isInsufficientMaterial()) {
    return {
      winner: null,
      title: 'Remis — Materi Tidak Cukup',
      detail: 'Tidak ada cukup bidak untuk membuat skakmat.',
    };
  }
  if (game.isThreefoldRepetition()) {
    return {
      winner: null,
      title: 'Remis — Pengulangan Tiga Kali',
      detail: 'Posisi yang sama muncul tiga kali.',
    };
  }
  if (game.isDrawByFiftyMoves()) {
    return {
      winner: null,
      title: 'Remis — Aturan 50 Langkah',
      detail: '50 langkah tanpa tangkapan atau langkah bidak.',
    };
  }
  return null;
}

function checkGameOver() {
  if (state.result) return true;
  const result = evaluateGameOver();
  if (!result) return false;
  state.result = result;
  state.engineBusy = false;
  updateEnginePanel();
  showGameOver(result);
  return true;
}

function showGameOver(result, delay) {
  const generation = state.generation;
  const wait = typeof delay === 'number' ? delay : 420;
  setTimeout(() => {
    if (generation !== state.generation || state.result !== result || state.review) return;
    els.gameOverTitle.textContent = result.title;
    els.gameOverDetail.textContent = result.detail;
    const plies = state.moveLog.length;
    els.gameOverMoves.textContent =
      plies === 0 ? 'Belum ada langkah' : Math.ceil(plies / 2) + ' langkah dimainkan';
    els.gameOverEmblem.textContent =
      result.winner === null ? '½' : result.winner === state.humanColor ? '♛' : '♚';
    els.gameOverReview.disabled = plies === 0;
    if (!els.gameOverDialog.open) els.gameOverDialog.showModal();
  }, wait);
}

/* ------------------------------------------------------------------ */
/* Game review                                                         */
/* ------------------------------------------------------------------ */

function whiteEvalFromScore(score, turn) {
  if (!score) return null;
  if (score.type === 'mate') {
    return { cp: null, mate: turn === 'w' ? score.value : -score.value };
  }
  return { cp: turn === 'w' ? score.value : -score.value, mate: null };
}

function evalToPawns(entry) {
  if (!entry) return 0;
  if (entry.mate != null) return entry.mate > 0 ? 10 : -10;
  return (entry.cp || 0) / 100;
}

function sameMove(a, b) {
  if (!a || !b) return false;
  return (
    a.from === b.from &&
    a.to === b.to &&
    (a.promotion || '') === (b.promotion || '')
  );
}

function uciMoveToSan(fen, move) {
  if (!move) return null;
  try {
    const tmp = new Chess(fen);
    const played = tmp.move({
      from: move.from,
      to: move.to,
      promotion: move.promotion || undefined,
    });
    return played ? played.san : null;
  } catch (_) {
    return null;
  }
}

function classifyReviewMove(review, idx) {
  const before = review.analysis[idx];
  const after = review.analysis[idx + 1];
  const move = review.moves[idx];
  if (!before || !after || !move || !before.white || !after.white) return null;
  const mover = idx % 2 === 0 ? 'w' : 'b';
  const sign = mover === 'w' ? 1 : -1;
  const delta = (evalToPawns(after.white) - evalToPawns(before.white)) * sign;
  const isBest = sameMove(move, before.best);
  let quality;
  if (isBest || delta >= -0.05) quality = 'best';
  else if (delta >= -0.35) quality = 'good';
  else if (delta >= -0.8) quality = 'inaccuracy';
  else if (delta >= -1.6) quality = 'mistake';
  else quality = 'blunder';
  return {
    quality,
    delta,
    bestSan: before.best ? uciMoveToSan(review.fens[idx], before.best) : null,
  };
}

function annotateReviewMove(review, idx) {
  const result = review.results[idx];
  if (!result) return;
  const el = els.moveList.querySelector('.move-san[data-ply="' + idx + '"]');
  if (!el) return;
  const meta = REVIEW_META[result.quality];
  el.dataset.quality = result.quality;
  el.dataset.mark = meta.mark;
  el.title = meta.label + (result.bestSan ? ' · Terbaik: ' + result.bestSan : '');
}

function renderReviewPanel() {
  const review = state.review;
  if (!review) return;
  els.reviewPanel.hidden = false;
  if (review.status === 'analyzing') {
    els.reviewStatus.textContent =
      'Menganalisis ' + Math.min(review.evaluated, review.total + 1) + '/' + (review.total + 1) + '…';
  } else if (review.status === 'error') {
    els.reviewStatus.textContent = 'Analisis gagal';
  } else {
    els.reviewStatus.textContent = 'Selesai';
  }

  els.reviewSummary.replaceChildren();
  for (const quality of REVIEW_ORDER) {
    const meta = REVIEW_META[quality];
    const chip = document.createElement('span');
    chip.className = 'review-chip';
    chip.dataset.quality = quality;
    chip.textContent = meta.mark + ' ' + meta.label + ' ' + review.summary[quality];
    els.reviewSummary.appendChild(chip);
  }

  els.reviewPly.textContent =
    review.ply === 0 ? 'Awal' : 'Langkah ' + review.ply + '/' + review.total;
  els.reviewPrev.disabled = review.ply <= 0;
  els.reviewNext.disabled = review.ply >= review.total;

  if (review.ply === 0) {
    els.reviewCurrent.textContent =
      'Posisi awal. Tekan Berikutnya atau klik langkah di Riwayat Langkah.';
  } else {
    const idx = review.ply - 1;
    const move = review.moves[idx];
    const turnLabel = idx % 2 === 0 ? 'Putih' : 'Hitam';
    const result = review.results[idx];
    if (result) {
      let text =
        'Langkah ' + review.ply + ' · ' + turnLabel + ' ' + move.san + ' — ' +
        REVIEW_META[result.quality].label;
      const entry = review.analysis[review.ply];
      if (entry && entry.white) {
        text += ' · Eval ' + formatEval(entry.white.cp ?? 0, entry.white.mate);
      }
      if (result.bestSan && result.bestSan !== move.san) {
        text += ' · Terbaik: ' + result.bestSan;
      }
      els.reviewCurrent.textContent = text;
    } else if (review.status === 'error') {
      els.reviewCurrent.textContent =
        turnLabel + ' ' + move.san + ' — ' + (review.error || 'analisis tidak tersedia');
    } else {
      els.reviewCurrent.textContent = turnLabel + ' ' + move.san + ' — menganalisis…';
    }
  }

  els.moveList.querySelectorAll('.move-san.is-review-current').forEach((el) => {
    el.classList.remove('is-review-current');
  });
  if (review.ply > 0) {
    const current = els.moveList.querySelector('.move-san[data-ply="' + (review.ply - 1) + '"]');
    if (current) current.classList.add('is-review-current');
  }
}

function prepareReviewMoveList() {
  let ply = 0;
  for (const el of els.moveList.querySelectorAll('.move-san')) {
    el.classList.remove('is-latest', 'is-review-current');
    if (!el.textContent) continue;
    el.dataset.ply = String(ply);
    ply += 1;
  }
}

function cleanupReviewMoveList() {
  let lastNonEmpty = null;
  for (const el of els.moveList.querySelectorAll('.move-san')) {
    el.classList.remove('is-review-current');
    delete el.dataset.ply;
    delete el.dataset.quality;
    delete el.dataset.mark;
    el.removeAttribute('title');
    if (el.textContent) lastNonEmpty = el;
  }
  if (lastNonEmpty) lastNonEmpty.classList.add('is-latest');
}

function clearReview() {
  const review = state.review;
  if (!review) return false;
  state.review = null;
  review.token = null;
  if (review.running) {
    review.running = false;
    engine.cancel();
  }
  els.reviewPanel.hidden = true;
  cleanupReviewMoveList();
  return true;
}

function exitReview() {
  if (!clearReview()) return;
  renderBoard();
  updateCaptured();
  updateStatus();
  updateTurnCards();
  updateControls();
  renderEval();
}

function goToReviewPly(ply) {
  const review = state.review;
  if (!review) return;
  const next = Math.max(0, Math.min(review.total, Number(ply) || 0));
  if (next === review.ply) return;
  review.ply = next;
  try {
    review.game.load(review.fens[next]);
  } catch (_) {
    /* posisi review tidak dapat dimuat */
  }
  renderBoard();
  updateCaptured();
  renderEval();
  updateStatus();
  renderReviewPanel();
}

async function analyzeReview(review) {
  if (!review || review.running) return;
  review.running = true;
  try {
    try {
      if (!state.engineReady) await state.engineInitPromise;
    } catch (_) {
      if (state.review === review) {
        review.status = 'error';
        review.error = 'Mesin tidak tersedia';
        renderReviewPanel();
        updateStatus();
      }
      return;
    }
    for (let i = 0; i <= review.total; i++) {
      if (state.review !== review || review.token == null) return;
      const entry = { white: null, best: null };
      const fen = review.fens[i];
      if (i === review.total) {
        const terminal = new Chess(fen);
        if (terminal.isCheckmate()) {
          entry.white = { cp: null, mate: terminal.turn() === 'w' ? -1 : 1 };
        } else if (terminal.isDraw()) {
          entry.white = { cp: 0, mate: null };
        }
      }
      if (!entry.white) {
        let lastScore = null;
        let best = null;
        try {
          best = await engine.search({
            fen,
            skill: 20,
            depth: REVIEW_DEPTH,
            movetime: REVIEW_MOVETIME,
            onInfo: (info) => {
              if (info.score) lastScore = info.score;
            },
          });
        } catch (error) {
          if (state.review === review) {
            review.status = 'error';
            review.error = error && error.message ? error.message : 'Analisis gagal';
          }
          break;
        }
        if (state.review !== review || review.token == null) return;
        if (!best) {
          review.status = 'error';
          review.error = 'Analisis dibatalkan';
          break;
        }
        const turn = fen.split(' ')[1] === 'b' ? 'b' : 'w';
        entry.best = best;
        entry.white = lastScore ? whiteEvalFromScore(lastScore, turn) : { cp: 0, mate: null };
      }
      review.analysis[i] = entry;
      review.evaluated = i + 1;
      if (i > 0) {
        const idx = i - 1;
        const classified = classifyReviewMove(review, idx);
        if (classified) {
          review.results[idx] = classified;
          if ((idx % 2 === 0 ? 'w' : 'b') === state.humanColor) {
            review.summary[classified.quality] += 1;
          }
          annotateReviewMove(review, idx);
        }
      }
      if (state.review !== review) return;
      renderReviewPanel();
      renderEval();
      updateStatus();
    }
    if (state.review === review) {
      if (review.status === 'analyzing') review.status = 'done';
      renderReviewPanel();
      updateStatus();
    }
  } finally {
    review.running = false;
  }
}

function openReview() {
  if (!state.result || state.review) return;
  const moves = state.moveLog.slice();
  if (!moves.length) {
    toast('Belum ada langkah untuk direview');
    return;
  }
  if (els.gameOverDialog.open) els.gameOverDialog.close();
  if (els.confirmDialog.open) els.confirmDialog.close();
  clearDragArtifacts();
  resetSelection();

  const replay = new Chess();
  const fens = [replay.fen()];
  for (const move of moves) {
    let played = null;
    try {
      played = replay.move({
        from: move.from,
        to: move.to,
        promotion: move.promotion || undefined,
      });
    } catch (_) {
      played = null;
    }
    if (!played) {
      toast('Riwayat langkah tidak dapat direview');
      return;
    }
    fens.push(replay.fen());
  }

  const review = {
    token: {},
    moves,
    fens,
    game: new Chess(fens[0]),
    ply: 0,
    total: moves.length,
    analysis: new Array(moves.length + 1).fill(null),
    results: new Array(moves.length).fill(null),
    summary: { best: 0, good: 0, inaccuracy: 0, mistake: 0, blunder: 0 },
    evaluated: 0,
    status: 'analyzing',
    running: false,
    error: null,
  };
  state.review = review;
  prepareReviewMoveList();
  els.reviewPanel.hidden = false;
  renderBoard();
  updateCaptured();
  updateStatus();
  updateTurnCards();
  updateControls();
  renderEval();
  renderReviewPanel();
  void analyzeReview(review);
}

function afterMove(move) {
  state.moveLog.push(move);
  state.lastMove = { from: move.from, to: move.to };
  state.hoverSquare = null;
  state.dragging = null;

  renderBoard();
  updateMoveList();
  updateCaptured();
  playMoveSound(move);

  const over = checkGameOver();

  updateStatus();
  updateTurnCards();
  updateControls();
  updateEnginePanel();
  renderEval();

  if (!over) {
    if (state.game.turn() !== state.humanColor) {
      void botMove();
    } else {
      state.engineBusy = false;
      updateStatus();
      updateTurnCards();
      updateEnginePanel();
    }
  }
}

function resetSelection() {
  state.selected = null;
  state.legalMoves = new Map();
  state.hoverSquare = null;
}

function clearSelection() {
  resetSelection();
  updateHighlights();
}

function selectSquare(square, skipHighlight) {
  state.selected = square;
  state.legalMoves = new Map();
  state.hoverSquare = null;
  if (square) {
    const moves = state.game.moves({ square, verbose: true });
    for (const move of moves) {
      if (!state.legalMoves.has(move.to)) state.legalMoves.set(move.to, move);
    }
  }
  if (!skipHighlight) updateHighlights();
}

function makeHumanMove(from, to, promotion) {
  let move = null;
  try {
    move = state.game.move({ from, to, promotion: promotion || undefined });
  } catch (_) {
    move = null;
  }
  if (!move) {
    toast('Langkah tidak valid');
    clearSelection();
    renderBoard();
    return;
  }
  resetSelection();
  state.dragging = null;
  afterMove(move);
}

function startNewGame(color) {
  const nextColor = color === 'b' ? 'b' : 'w';
  state.generation += 1;
  engine.cancel();
  clearDragArtifacts();
  closeDialogs();
  clearReview();

  state.game = new Chess();
  state.moveLog = [];
  state.humanColor = nextColor;
  state.orientation = nextColor;
  resetSelection();
  state.dragging = null;
  state.lastMove = null;
  state.result = null;
  state.engineBusy = false;
  state.engineInfo = { depth: 0, nodes: 0, pv: [] };
  state.evalCp = 0;
  state.evalMate = null;
  state.pendingPromotion = null;
  state.inputLocked = false;

  if (state.engineReady) engine.newGame();
  savePreferences();
  renderAll();

  if (nextColor === 'b') {
    void botMove();
  } else {
    updateStatus();
    updateTurnCards();
    updateControls();
  }
}

function undoMove() {
  if (!state.moveLog.length || state.pendingPromotion) return;

  state.generation += 1;
  engine.cancel();
  state.engineBusy = false;
  state.result = null;
  if (els.gameOverDialog.open) els.gameOverDialog.close();
  clearDragArtifacts();
  clearReview();

  const last = state.moveLog.pop();
  state.game.undo();
  if (last && last.color !== state.humanColor && state.moveLog.length > 0) {
    const previous = state.moveLog[state.moveLog.length - 1];
    if (previous.color === state.humanColor) {
      state.moveLog.pop();
      state.game.undo();
    }
  }

  resetSelection();
  state.dragging = null;
  const remaining = state.moveLog;
  state.lastMove = remaining.length
    ? { from: remaining[remaining.length - 1].from, to: remaining[remaining.length - 1].to }
    : null;
  state.engineInfo = { depth: 0, nodes: 0, pv: [] };
  state.evalCp = 0;
  state.evalMate = null;

  renderAll();

  if (state.game.turn() !== state.humanColor) {
    void botMove();
  }
}

function flipBoard() {
  state.orientation = state.orientation === 'w' ? 'b' : 'w';
  renderBoard();
  renderEval();
}

function requestSideColor(color) {
  if (color !== 'w' && color !== 'b') return;
  if (color === state.humanColor) return;
  const apply = () => startNewGame(color);
  if (state.moveLog.length > 0 && !state.result) {
    showConfirm({
      title: 'Ganti sisi?',
      message: 'Mengganti warna akan memulai game baru. Progres saat ini akan hilang.',
      confirmLabel: 'Ganti & Mulai Baru',
      onConfirm: apply,
    });
  } else {
    apply();
  }
}

function requestNewGame() {
  const apply = () => startNewGame(state.humanColor);
  if (state.moveLog.length > 0 && !state.result) {
    showConfirm({
      title: 'Mulai game baru?',
      message: 'Progres game saat ini akan hilang.',
      confirmLabel: 'Ya, mulai baru',
      onConfirm: apply,
    });
  } else {
    apply();
  }
}

function requestResign() {
  if (state.result) return;
  showConfirm({
    title: 'Menyerah?',
    message: 'Game akan berakhir dan Stockfish dinyatakan menang.',
    confirmLabel: 'Ya, menyerah',
    cancelLabel: 'Lanjut main',
    danger: true,
    onConfirm: () => {
      state.generation += 1;
      engine.cancel();
      state.engineBusy = false;
      clearDragArtifacts();
      resetSelection();
      state.dragging = null;
      state.result = {
        winner: state.humanColor === 'w' ? 'b' : 'w',
        title: 'Kamu menyerah',
        detail: 'Stockfish menang kali ini. Tekan "Main Lagi" untuk mencoba lagi.',
      };
      updateHighlights();
      updateStatus();
      updateTurnCards();
      updateControls();
      updateEnginePanel();
      playSound('lose');
      showGameOver(state.result, 0);
    },
  });
}

/* ------------------------------------------------------------------ */
/* Promotion                                                           */
/* ------------------------------------------------------------------ */

function openPromotion(from, to, context) {
  state.pendingPromotion = { from, to, dragCtx: context || null };
  els.promotionChoices.replaceChildren();
  const options = [
    { type: 'q', label: 'Ratu' },
    { type: 'r', label: 'Benteng' },
    { type: 'b', label: 'Gajah' },
    { type: 'n', label: 'Kuda' },
  ];
  for (const option of options) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'promo-btn';
    button.dataset.piece = option.type;
    const img = document.createElement('img');
    img.src = pieceImage(state.humanColor, option.type);
    img.alt = option.label;
    img.draggable = false;
    const label = document.createElement('span');
    label.textContent = option.label;
    button.append(img, label);
    button.addEventListener('click', () => finishPromotion(option.type));
    els.promotionChoices.appendChild(button);
  }
  updateHighlights();
  updateControls();
  if (!els.promotionDialog.open) els.promotionDialog.showModal();
}

function finishPromotion(pieceType) {
  const pending = state.pendingPromotion;
  if (!pending) return;
  state.pendingPromotion = null;
  if (els.promotionDialog.open) els.promotionDialog.close();
  if (pending.dragCtx && pending.dragCtx.ghost && pending.dragCtx.ghost.isConnected) {
    pending.dragCtx.ghost.remove();
  }
  makeHumanMove(pending.from, pending.to, pieceType);
}

function cancelPromotion() {
  const pending = state.pendingPromotion;
  if (!pending) return;
  state.pendingPromotion = null;
  if (els.promotionDialog.open) els.promotionDialog.close();
  if (pending.dragCtx) {
    const ctx = pending.dragCtx;
    ctx.inner.classList.remove('is-lifted');
    ctx.ghost.style.transition = 'transform 160ms cubic-bezier(.2,.8,.3,1)';
    void ctx.ghost.offsetWidth;
    ctx.ghost.style.transform = 'translate3d(0, 0, 0)';
    setTimeout(() => {
      if (ctx.ghost.isConnected) ctx.ghost.remove();
      if (ctx.pieceEl.isConnected) ctx.pieceEl.classList.remove('is-drag-source');
    }, 180);
  }
  clearSelection();
  updateControls();
}

/* ------------------------------------------------------------------ */
/* Confirm dialog                                                      */
/* ------------------------------------------------------------------ */

function showConfirm({ title, message, confirmLabel, cancelLabel, danger, onConfirm }) {
  confirmAction = onConfirm || null;
  els.confirmTitle.textContent = title || 'Yakin?';
  els.confirmMessage.textContent = message || '';
  els.confirmOk.textContent = confirmLabel || 'Ya';
  els.confirmCancel.textContent = cancelLabel || 'Batal';
  els.confirmOk.classList.toggle('btn-danger', !!danger);
  if (!els.confirmDialog.open) els.confirmDialog.showModal();
}

function closeDialogs() {
  for (const dialog of [els.gameOverDialog, els.confirmDialog, els.promotionDialog]) {
    if (dialog.open) dialog.close();
  }
}

/* ------------------------------------------------------------------ */
/* Dragging                                                            */
/* ------------------------------------------------------------------ */

function cleanupDragListeners() {
  window.removeEventListener('pointermove', onDragMove);
  window.removeEventListener('pointerup', onDragUp);
  window.removeEventListener('pointercancel', onDragCancel);
  window.removeEventListener('blur', onDragBlur);
}

function clearDragArtifacts() {
  cleanupDragListeners();
  if (dragCtx) {
    if (dragCtx.raf) cancelAnimationFrame(dragCtx.raf);
    dragCtx = null;
  }
  els.dragLayer.replaceChildren();
  document.body.classList.remove('is-dragging');
  document.querySelectorAll('.piece.is-drag-source').forEach((el) => el.classList.remove('is-drag-source'));
  state.dragging = null;
  state.hoverSquare = null;
  state.pendingPromotion = null;
  state.inputLocked = false;
  if (els.promotionDialog.open) els.promotionDialog.close();
}

function beginDrag(event, squareEl, square, piece, wasSelected) {
  const pieceEl = squareEl.querySelector('.piece');
  if (!pieceEl) return;
  const rect = pieceEl.getBoundingClientRect();
  if (!rect.width || !rect.height) return;

  const ghost = document.createElement('div');
  ghost.className = 'drag-ghost';
  ghost.style.left = rect.left + 'px';
  ghost.style.top = rect.top + 'px';
  ghost.style.width = rect.width + 'px';
  ghost.style.height = rect.height + 'px';

  const inner = document.createElement('div');
  inner.className = 'drag-ghost-inner';
  const grabX = Math.min(rect.width, Math.max(0, event.clientX - rect.left));
  const grabY = Math.min(rect.height, Math.max(0, event.clientY - rect.top));
  inner.style.transformOrigin = grabX + 'px ' + grabY + 'px';

  const img = document.createElement('img');
  img.src = pieceImage(piece.color, piece.type);
  img.alt = '';
  img.draggable = false;
  inner.appendChild(img);
  ghost.appendChild(inner);
  els.dragLayer.appendChild(ghost);
  document.body.classList.add('is-dragging');

  pieceEl.classList.add('is-drag-source');
  state.dragging = square;
  state.hoverSquare = null;
  updateHighlights();

  const ctx = {
    pointerId: event.pointerId,
    from: square,
    piece,
    wasSelected,
    startX: event.clientX,
    startY: event.clientY,
    lastEvent: event,
    rect,
    ghost,
    inner,
    pieceEl,
    moved: false,
    raf: null,
  };
  dragCtx = ctx;

  requestAnimationFrame(() => {
    if (dragCtx === ctx) inner.classList.add('is-lifted');
  });

  window.addEventListener('pointermove', onDragMove, { passive: false });
  window.addEventListener('pointerup', onDragUp);
  window.addEventListener('pointercancel', onDragCancel);
  window.addEventListener('blur', onDragBlur);
}

function onDragMove(event) {
  if (!dragCtx || event.pointerId !== dragCtx.pointerId) return;
  if (event.cancelable) event.preventDefault();
  const ctx = dragCtx;
  ctx.lastEvent = event;
  const dx = event.clientX - ctx.startX;
  const dy = event.clientY - ctx.startY;
  if (!ctx.moved && dx * dx + dy * dy > 16) ctx.moved = true;

  if (!ctx.raf) {
    ctx.raf = requestAnimationFrame(() => {
      if (dragCtx !== ctx) return;
      ctx.raf = null;
      const ev = ctx.lastEvent;
      if (!ev) return;
      const moveX = ev.clientX - ctx.startX;
      const moveY = ev.clientY - ctx.startY;
      ctx.ghost.style.transform = 'translate3d(' + moveX + 'px, ' + moveY + 'px, 0)';
      const square = squareFromPoint(ev.clientX, ev.clientY);
      const hover = square && square !== ctx.from && state.legalMoves.has(square) ? square : null;
      setHoverSquare(hover);
    });
  }
}

function cancelActiveDrag() {
  if (!dragCtx) return;
  const ctx = dragCtx;
  cleanupDragListeners();
  document.body.classList.remove('is-dragging');
  if (ctx.raf) cancelAnimationFrame(ctx.raf);
  dragCtx = null;
  state.dragging = null;
  state.hoverSquare = null;
  if (ctx.ghost.isConnected) ctx.ghost.remove();
  if (ctx.pieceEl.isConnected) ctx.pieceEl.classList.remove('is-drag-source');
  updateHighlights();
}

function onDragCancel(event) {
  if (!dragCtx) return;
  if (event && event.pointerId != null && event.pointerId !== dragCtx.pointerId) return;
  cancelActiveDrag();
}

function onDragBlur() {
  cancelActiveDrag();
}

function animateGhostToSquare(ctx, square) {
  return new Promise((resolve) => {
    const target = squareRect(square);
    const dx = target.left + target.width / 2 - (ctx.rect.left + ctx.rect.width / 2);
    const dy = target.top + target.height / 2 - (ctx.rect.top + ctx.rect.height / 2);
    const last = ctx.lastEvent;
    if (last) {
      ctx.ghost.style.transform =
        'translate3d(' + (last.clientX - ctx.startX) + 'px, ' + (last.clientY - ctx.startY) + 'px, 0)';
    }
    ctx.inner.classList.remove('is-lifted');
    void ctx.ghost.offsetWidth;
    ctx.ghost.style.transition = 'transform 130ms cubic-bezier(.2,.8,.3,1)';
    ctx.ghost.style.transform = 'translate3d(' + dx + 'px, ' + dy + 'px, 0)';
    setTimeout(resolve, 140);
  });
}

function onDragUp(event) {
  if (!dragCtx || event.pointerId !== dragCtx.pointerId) return;
  const ctx = dragCtx;
  cleanupDragListeners();
  document.body.classList.remove('is-dragging');
  if (ctx.raf) {
    cancelAnimationFrame(ctx.raf);
    ctx.raf = null;
  }
  dragCtx = null;
  state.dragging = null;
  state.hoverSquare = null;

  const dropSquare = squareFromPoint(event.clientX, event.clientY);

  if (!ctx.moved) {
    if (ctx.ghost.isConnected) ctx.ghost.remove();
    if (ctx.pieceEl.isConnected) ctx.pieceEl.classList.remove('is-drag-source');
    if (ctx.wasSelected) {
      clearSelection();
    } else {
      updateHighlights();
    }
    return;
  }

  if (dropSquare && dropSquare !== ctx.from && state.legalMoves.has(dropSquare)) {
    const legalMove = state.legalMoves.get(dropSquare);

    if (legalMove.promotion) {
      state.inputLocked = true;
      updateHighlights();
      animateGhostToSquare(ctx, dropSquare).then(() => {
        if (!ctx.ghost.isConnected) return;
        state.inputLocked = false;
        openPromotion(ctx.from, dropSquare, ctx);
      });
      return;
    }

    makeHumanMove(ctx.from, dropSquare, null);
    const targetRect = squareRect(dropSquare);
    const dx = targetRect.left + targetRect.width / 2 - (ctx.rect.left + ctx.rect.width / 2);
    const dy = targetRect.top + targetRect.height / 2 - (ctx.rect.top + ctx.rect.height / 2);
    const last = ctx.lastEvent || event;
    ctx.ghost.style.transform =
      'translate3d(' + (last.clientX - ctx.startX) + 'px, ' + (last.clientY - ctx.startY) + 'px, 0)';
    void ctx.ghost.offsetWidth;
    ctx.ghost.style.transition = 'transform 120ms cubic-bezier(.2,.8,.3,1)';
    ctx.ghost.style.transform = 'translate3d(' + dx + 'px, ' + dy + 'px, 0)';

    const targetPiece = els.board.querySelector(
      '.square[data-square="' + dropSquare + '"] .piece'
    );
    if (targetPiece) targetPiece.classList.add('is-drag-source');
    setTimeout(() => {
      if (ctx.ghost.isConnected) ctx.ghost.remove();
      if (targetPiece && targetPiece.isConnected) targetPiece.classList.remove('is-drag-source');
    }, 130);
    return;
  }

  ctx.inner.classList.remove('is-lifted');
  const last = ctx.lastEvent || event;
  ctx.ghost.style.transform =
    'translate3d(' + (last.clientX - ctx.startX) + 'px, ' + (last.clientY - ctx.startY) + 'px, 0)';
  void ctx.ghost.offsetWidth;
  ctx.ghost.style.transition = 'transform 160ms cubic-bezier(.2,.8,.3,1)';
  ctx.ghost.style.transform = 'translate3d(0, 0, 0)';
  clearSelection();
  setTimeout(() => {
    if (ctx.ghost.isConnected) ctx.ghost.remove();
    if (ctx.pieceEl.isConnected) ctx.pieceEl.classList.remove('is-drag-source');
  }, 180);
}

function handleBoardPointerDown(event) {
  if (event.pointerType === 'mouse' && event.button !== 0) return;
  if (event.isPrimary === false) return;
  if (dragCtx || state.pendingPromotion || state.inputLocked) return;

  const squareEl = event.target.closest('.square');
  if (!squareEl || !els.board.contains(squareEl)) return;
  const square = squareEl.dataset.square;

  if (!canHumanMoveNow()) return;

  if (state.selected && state.selected !== square && state.legalMoves.has(square)) {
    event.preventDefault();
    const targetMove = state.legalMoves.get(square);
    if (targetMove.promotion) {
      openPromotion(state.selected, square, null);
      return;
    }
    makeHumanMove(state.selected, square, null);
    return;
  }

  const piece = state.game.get(square);
  if (piece && piece.color === state.humanColor) {
    event.preventDefault();
    const wasSelected = state.selected === square;
    selectSquare(square, true);
    beginDrag(event, squareEl, square, piece, wasSelected);
    return;
  }

  if (state.selected) {
    clearSelection();
  }
}

/* ------------------------------------------------------------------ */
/* Sound                                                               */
/* ------------------------------------------------------------------ */

function ensureAudioContext() {
  const Ctor = window.AudioContext || window.webkitAudioContext;
  if (!Ctor) return null;
  if (!audioCtx) audioCtx = new Ctor();
  if (audioCtx.state === 'suspended') {
    const resumed = audioCtx.resume();
    if (resumed && typeof resumed.catch === 'function') resumed.catch(() => {});
  }
  return audioCtx;
}

function primeSoundAssets() {
  for (const kind of Object.keys(soundAssets)) {
    const asset = soundAssets[kind];
    if (!asset.raw) {
      fetch(asset.url, { cache: 'force-cache' })
        .then((response) => {
          if (!response.ok) throw new Error('HTTP ' + response.status);
          return response.arrayBuffer();
        })
        .then((raw) => {
          asset.raw = raw;
        })
        .catch(() => {});
    }
    if (!asset.audio) {
      try {
        const audio = new Audio(asset.url);
        audio.preload = 'auto';
        audio.volume = 1;
        asset.audio = audio;
      } catch (_) {
        /* audio element unavailable */
      }
    }
  }
}

function decodeSoundAsset(kind, ctx) {
  const asset = soundAssets[kind];
  if (!asset) return Promise.resolve(null);
  if (asset.buffer) return Promise.resolve(asset.buffer);
  if (!ctx) return Promise.resolve(null);
  if (!asset.loading) {
    asset.loading = (async () => {
      let raw = asset.raw;
      if (!raw) {
        const response = await fetch(asset.url, { cache: 'force-cache' });
        if (!response.ok) throw new Error('HTTP ' + response.status);
        raw = await response.arrayBuffer();
        asset.raw = raw;
      }
      const buffer = await new Promise((resolve, reject) => {
        const copy = raw.slice(0);
        const result = ctx.decodeAudioData(copy, resolve, reject);
        if (result && typeof result.then === 'function') result.then(resolve, reject);
      });
      asset.buffer = buffer;
      return buffer;
    })()
      .catch(() => null)
      .finally(() => {
        asset.loading = null;
      });
  }
  return asset.loading;
}

function unlockAudio() {
  const ctx = ensureAudioContext();
  if (!ctx) return;
  for (const kind of Object.keys(soundAssets)) {
    void decodeSoundAsset(kind, ctx);
  }
}

function playSample(kind) {
  if (!state.soundOn) return true;
  const asset = soundAssets[kind];
  if (!asset) return false;
  const ctx = ensureAudioContext();
  if (ctx) {
    if (asset.buffer) {
      try {
        const source = ctx.createBufferSource();
        source.buffer = asset.buffer;
        const gain = ctx.createGain();
        gain.gain.value = 1;
        source.connect(gain).connect(ctx.destination);
        source.start(0);
        return true;
      } catch (_) {
        /* fall back to HTMLAudioElement */
      }
    } else {
      void decodeSoundAsset(kind, ctx);
    }
  }
  if (!asset.audio) {
    try {
      asset.audio = new Audio(asset.url);
      asset.audio.preload = 'auto';
      asset.audio.volume = 1;
    } catch (_) {
      return false;
    }
  }
  try {
    asset.audio.currentTime = 0;
    const attempt = asset.audio.play();
    if (attempt && typeof attempt.catch === 'function') attempt.catch(() => {});
    return true;
  } catch (_) {
    return false;
  }
}

function playSound(kind) {
  if (!state.soundOn) return;
  try {
    const Ctor = window.AudioContext || window.webkitAudioContext;
    if (!Ctor) return;
    if (!audioCtx) audioCtx = new Ctor();
    if (audioCtx.state === 'suspended') void audioCtx.resume();
    const base = audioCtx.currentTime + 0.01;

    const note = (freq, start, duration, type, volume, slideTo) => {
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = type || 'triangle';
      osc.frequency.setValueAtTime(freq, start);
      if (slideTo) osc.frequency.exponentialRampToValueAtTime(Math.max(30, slideTo), start + duration);
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(volume, start + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
      osc.connect(gain).connect(audioCtx.destination);
      osc.start(start);
      osc.stop(start + duration + 0.03);
    };

    if (kind === 'move') {
      note(420, base, 0.07, 'triangle', 0.035, 240);
    } else if (kind === 'capture') {
      note(260, base, 0.08, 'sawtooth', 0.03, 130);
      note(480, base + 0.045, 0.06, 'triangle', 0.03, 260);
    } else if (kind === 'castle') {
      note(380, base, 0.05, 'triangle', 0.03, 280);
      note(500, base + 0.06, 0.06, 'triangle', 0.03, 340);
    } else if (kind === 'check') {
      note(660, base, 0.08, 'triangle', 0.04);
      note(880, base + 0.085, 0.11, 'triangle', 0.035);
    } else if (kind === 'win') {
      [523.25, 659.25, 783.99, 1046.5].forEach((freq, i) => {
        note(freq, base + i * 0.085, 0.16, 'triangle', 0.035);
      });
    } else if (kind === 'lose') {
      [392, 329.63, 261.63].forEach((freq, i) => {
        note(freq, base + i * 0.11, 0.2, 'sine', 0.035);
      });
    } else if (kind === 'draw') {
      note(440, base, 0.12, 'sine', 0.03);
      note(440, base + 0.15, 0.16, 'sine', 0.03);
    }
  } catch (_) {
    /* audio is best-effort */
  }
}

function playMoveSound(move) {
  if (!state.soundOn) return;
  const isCapture = !!(move && (move.flags.includes('c') || move.flags.includes('e')));
  if (!playSample(isCapture ? 'capture' : 'move')) {
    playSound(isCapture ? 'capture' : 'move');
  }
  if (state.result) {
    if (state.result.winner === null) playSound('draw');
    else playSound(state.result.winner === state.humanColor ? 'win' : 'lose');
  }
}

/* ------------------------------------------------------------------ */
/* Clipboard                                                           */
/* ------------------------------------------------------------------ */

function getPgn() {
  const game = state.game;
  const humanWhite = state.humanColor === 'w';
  let result = '*';
  if (state.result) {
    if (state.result.winner === 'w') result = '1-0';
    else if (state.result.winner === 'b') result = '0-1';
    else result = '1/2-1/2';
  }
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  game.setHeader('Event', 'Gambit — Catur vs Stockfish 19 Lite');
  game.setHeader('Site', 'Chess-Website');
  game.setHeader('Date', y + '.' + m + '.' + d);
  game.setHeader('Round', '-');
  game.setHeader('White', humanWhite ? 'Kamu' : 'Stockfish 19 Lite');
  game.setHeader('Black', humanWhite ? 'Stockfish 19 Lite' : 'Kamu');
  game.setHeader('Result', result);
  return game.pgn();
}

async function copyText(text, label) {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
    } else {
      const area = document.createElement('textarea');
      area.value = text;
      area.style.position = 'fixed';
      area.style.opacity = '0';
      document.body.appendChild(area);
      area.select();
      const ok = document.execCommand('copy');
      area.remove();
      if (!ok) throw new Error('copy failed');
    }
    toast(label + ' disalin ke clipboard');
  } catch (_) {
    toast('Gagal menyalin ' + label);
  }
}

/* ------------------------------------------------------------------ */
/* Events                                                              */
/* ------------------------------------------------------------------ */

function bindEvents() {
  window.addEventListener('pointerdown', unlockAudio, { passive: true, capture: true });
  window.addEventListener('keydown', unlockAudio, { capture: true });
  els.board.addEventListener('pointerdown', handleBoardPointerDown);
  els.board.addEventListener('contextmenu', (event) => {
    event.preventDefault();
    if (dragCtx) return;
    if (canHumanMoveNow() && state.selected) clearSelection();
  });

  window.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && dragCtx) cancelActiveDrag();
    if (state.review && !event.altKey && !event.ctrlKey && !event.metaKey) {
      if (event.key === 'ArrowLeft') goToReviewPly(state.review.ply - 1);
      else if (event.key === 'ArrowRight') goToReviewPly(state.review.ply + 1);
    }
  });

  els.flipBtn.addEventListener('click', flipBoard);

  els.soundBtn.addEventListener('click', () => {
    state.soundOn = !state.soundOn;
    savePreferences();
    updateSettingsUI();
  });

  els.newGameBtn.addEventListener('click', requestNewGame);
  els.undoBtn.addEventListener('click', undoMove);
  els.resignBtn.addEventListener('click', requestResign);
  els.copyPgnBtn.addEventListener('click', () => copyText(getPgn(), 'PGN'));
  els.copyFenBtn.addEventListener('click', () => copyText(state.game.fen(), 'FEN'));

  els.difficultyGroup.addEventListener('click', (event) => {
    const btn = event.target.closest('button[data-difficulty]');
    if (!btn) return;
    const value = btn.dataset.difficulty;
    if (!DIFFICULTIES[value] || state.difficulty === value) return;
    state.difficulty = value;
    savePreferences();
    updateSettingsUI();
    updateStatus();
    toast('Level ' + DIFFICULTIES[value].label + ' dipilih');
  });

  els.sideGroup.addEventListener('click', (event) => {
    const btn = event.target.closest('button[data-color]');
    if (!btn) return;
    requestSideColor(btn.dataset.color);
  });

  els.engineRetryBtn.addEventListener('click', () => {
    void initEngine();
  });

  els.gameOverAgain.addEventListener('click', () => {
    if (els.gameOverDialog.open) els.gameOverDialog.close();
    startNewGame(state.humanColor);
  });
  els.gameOverClose.addEventListener('click', () => {
    if (els.gameOverDialog.open) els.gameOverDialog.close();
  });
  els.gameOverReview.addEventListener('click', openReview);
  els.reviewBtn.addEventListener('click', openReview);
  els.reviewPrev.addEventListener('click', () => {
    if (state.review) goToReviewPly(state.review.ply - 1);
  });
  els.reviewNext.addEventListener('click', () => {
    if (state.review) goToReviewPly(state.review.ply + 1);
  });
  els.reviewExit.addEventListener('click', exitReview);
  els.moveList.addEventListener('click', (event) => {
    if (!state.review) return;
    const san = event.target.closest('.move-san[data-ply]');
    if (san) goToReviewPly(Number(san.dataset.ply) + 1);
  });

  els.promoCancel.addEventListener('click', cancelPromotion);
  els.promotionDialog.addEventListener('cancel', (event) => {
    event.preventDefault();
    cancelPromotion();
  });
  els.promotionDialog.addEventListener('click', (event) => {
    if (event.target === els.promotionDialog) cancelPromotion();
  });

  els.confirmOk.addEventListener('click', () => {
    const action = confirmAction;
    confirmAction = null;
    if (els.confirmDialog.open) els.confirmDialog.close();
    if (action) action();
  });
  els.confirmCancel.addEventListener('click', () => {
    confirmAction = null;
    if (els.confirmDialog.open) els.confirmDialog.close();
  });
  els.confirmDialog.addEventListener('cancel', () => {
    confirmAction = null;
  });
  els.confirmDialog.addEventListener('click', (event) => {
    if (event.target === els.confirmDialog) {
      confirmAction = null;
      els.confirmDialog.close();
    }
  });
}

function init() {
  loadPreferences();
  bindEvents();
  primeSoundAssets();
  initEngine();
  startNewGame(state.humanColor);

  if (new URLSearchParams(location.search).has('debug')) {
    window.__gambitDebug = {
      state,
      engine,
      soundAssets,
      makeHumanMove,
      startNewGame,
      undoMove,
      openReview,
      exitReview,
      squareRect,
      selectSquare,
      renderAll,
    };
  }
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', init);
} else {
  init();
}
