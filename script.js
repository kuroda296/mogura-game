const HOLE_COUNT = 9;
const GAME_DURATION = 30;
const POINTS_PER_HIT = 10;
const PENALTY_POINTS = 10;
const DECOY_CHANCE = 0.28;
const MIN_SHOW_TIME = 600;
const MAX_SHOW_TIME = 1200;
const MIN_SPAWN_DELAY = 400;
const MAX_SPAWN_DELAY = 900;

const MOLE_HTML = `
  <span class="target-figure target-mole">
    <span class="mole-simple-head"></span>
    <span class="mole-simple-nose"></span>
  </span>
`;

const DECOY_TYPES = [
  {
    kind: "rabbit",
    html: `
      <span class="target-figure target-decoy target-rabbit">
        <span class="decoy-ear decoy-ear-left"></span>
        <span class="decoy-ear decoy-ear-right"></span>
        <span class="decoy-face"></span>
      </span>
    `,
    label: "うさぎ",
  },
  {
    kind: "bomb",
    html: `
      <span class="target-figure target-decoy target-bomb">
        <span class="bomb-body"></span>
        <span class="bomb-fuse"></span>
        <span class="bomb-mark">!</span>
      </span>
    `,
    label: "爆弾",
  },
];

const board = document.getElementById("board");
const scoreEl = document.getElementById("score");
const timeEl = document.getElementById("time");
const replayBtn = document.getElementById("replay-btn");
const titleBtn = document.getElementById("title-btn");
const messageEl = document.getElementById("message");
const startScreen = document.getElementById("start-screen");
const gameScreen = document.getElementById("game-screen");
const enterGameBtn = document.getElementById("enter-game-btn");

let score = 0;
let timeLeft = GAME_DURATION;
let isPlaying = false;
let boardCreated = false;
let timerId = null;
let spawnTimeoutId = null;
let activeHoleIndex = null;
let activeTargetType = null;
let hideTimeoutId = null;

const sound = {
  ctx: null,

  init() {
    if (this.ctx) {
      if (this.ctx.state === "suspended") {
        this.ctx.resume();
      }
      return;
    }

    const AudioContext = window.AudioContext || window.webkitAudioContext;
    if (!AudioContext) return;

    this.ctx = new AudioContext();
  },

  tone({ frequency, duration, type = "sine", volume = 0.12, when = 0, decay = 0.08 }) {
    if (!this.ctx) return;

    const start = this.ctx.currentTime + when;
    const end = start + duration;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();

    osc.type = type;
    osc.frequency.setValueAtTime(frequency, start);
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(volume, start + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, end);

    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(start);
    osc.stop(end + decay);
  },

  noise({ duration, volume = 0.08, when = 0 }) {
    if (!this.ctx) return;

    const start = this.ctx.currentTime + when;
    const end = start + duration;
    const bufferSize = Math.floor(this.ctx.sampleRate * duration);
    const buffer = this.ctx.createBuffer(1, bufferSize, this.ctx.sampleRate);
    const data = buffer.getChannelData(0);

    for (let i = 0; i < bufferSize; i++) {
      data[i] = Math.random() * 2 - 1;
    }

    const source = this.ctx.createBufferSource();
    source.buffer = buffer;

    const filter = this.ctx.createBiquadFilter();
    filter.type = "bandpass";
    filter.frequency.value = 900;
    filter.Q.value = 0.6;

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(volume, start);
    gain.gain.exponentialRampToValueAtTime(0.0001, end);

    source.connect(filter);
    filter.connect(gain);
    gain.connect(this.ctx.destination);
    source.start(start);
    source.stop(end);
  },

  playStart() {
    this.tone({ frequency: 523, duration: 0.08, volume: 0.1 });
    this.tone({ frequency: 659, duration: 0.08, volume: 0.1, when: 0.08 });
    this.tone({ frequency: 784, duration: 0.14, volume: 0.12, when: 0.16 });
  },

  playPop() {
    this.tone({ frequency: 420, duration: 0.05, type: "triangle", volume: 0.07 });
    this.tone({ frequency: 620, duration: 0.07, type: "triangle", volume: 0.06, when: 0.03 });
  },

  playHit() {
    this.noise({ duration: 0.05, volume: 0.1 });
    this.tone({ frequency: 180, duration: 0.08, type: "square", volume: 0.08 });
    this.tone({ frequency: 880, duration: 0.06, type: "sine", volume: 0.07, when: 0.02 });
  },

  playBad() {
    this.tone({ frequency: 220, duration: 0.12, type: "sawtooth", volume: 0.08 });
    this.tone({ frequency: 140, duration: 0.16, type: "sawtooth", volume: 0.07, when: 0.08 });
  },

  playMiss() {
    this.tone({ frequency: 220, duration: 0.1, type: "sine", volume: 0.05 });
    this.tone({ frequency: 160, duration: 0.12, type: "sine", volume: 0.04, when: 0.06 });
  },

  playEnd() {
    this.tone({ frequency: 660, duration: 0.1, volume: 0.08 });
    this.tone({ frequency: 520, duration: 0.1, volume: 0.08, when: 0.1 });
    this.tone({ frequency: 392, duration: 0.18, volume: 0.1, when: 0.2 });
  },
};

function createBoard() {
  board.innerHTML = "";

  for (let i = 0; i < HOLE_COUNT; i++) {
    const hole = document.createElement("div");
    hole.className = "hole";
    hole.dataset.index = String(i);

    const holeInner = document.createElement("div");
    holeInner.className = "hole-inner";
    holeInner.addEventListener("click", (event) => handleHoleClick(i, event));

    const target = document.createElement("button");
    target.type = "button";
    target.className = "target";
    target.setAttribute("aria-label", `穴 ${i + 1}`);
    target.innerHTML = MOLE_HTML;
    target.tabIndex = -1;

    holeInner.appendChild(target);
    hole.appendChild(holeInner);
    board.appendChild(hole);
  }

  boardCreated = true;
}

function getTargetButton(index) {
  return board.querySelector(`.hole[data-index="${index}"] .target`);
}

function getHoleInner(index) {
  return board.querySelector(`.hole[data-index="${index}"] .hole-inner`);
}

function isClickInsideCircle(event, element, inset = 0) {
  const rect = element.getBoundingClientRect();
  const x = event.clientX - rect.left;
  const y = event.clientY - rect.top;
  const radius = Math.min(rect.width, rect.height) / 2 - inset;
  const dx = x - rect.width / 2;
  const dy = y - rect.height / 2;

  return dx * dx + dy * dy <= radius * radius;
}

function isClickInsideElementCircle(event, element) {
  const rect = element.getBoundingClientRect();
  const cx = rect.left + rect.width / 2;
  const cy = rect.top + rect.height / 2;
  const radius = Math.min(rect.width, rect.height) / 2;
  const dx = event.clientX - cx;
  const dy = event.clientY - cy;

  return dx * dx + dy * dy <= radius * radius;
}

function isClickInsideElement(event, element) {
  const rect = element.getBoundingClientRect();
  return (
    event.clientX >= rect.left &&
    event.clientX <= rect.right &&
    event.clientY >= rect.top &&
    event.clientY <= rect.bottom
  );
}

function isClickOnDecoy(event, target) {
  const decoy = target.querySelector(".target-decoy");
  if (!decoy) return false;

  const parts = decoy.querySelectorAll(
    ".decoy-ear, .decoy-face, .bomb-body, .bomb-fuse, .bomb-mark"
  );

  for (const part of parts) {
    if (isClickInsideElement(event, part)) {
      return true;
    }
  }

  return isClickInsideElement(event, decoy);
}

function isValidHitArea(index, event) {
  const holeInner = getHoleInner(index);
  const target = getTargetButton(index);

  if (!holeInner || !target || !target.classList.contains("up")) {
    return false;
  }

  const frameInset = 4;
  if (!isClickInsideCircle(event, holeInner, frameInset)) {
    return false;
  }

  if (activeTargetType === "mole") {
    const head = target.querySelector(".mole-simple-head");
    return head ? isClickInsideElementCircle(event, head) : false;
  }

  return isClickOnDecoy(event, target);
}

function handleHoleClick(index, event) {
  if (!isPlaying || activeHoleIndex !== index) return;
  if (!isValidHitArea(index, event)) return;

  whackTarget(index);
}

function setMessage(text) {
  messageEl.textContent = text;
}

function updateScoreDisplay() {
  scoreEl.textContent = String(score);
}

function updateTimeDisplay() {
  timeEl.textContent = String(timeLeft);
}

function showPopup(index, text, isBad = false) {
  const hole = board.querySelector(`.hole[data-index="${index}"]`);
  const popup = document.createElement("span");
  popup.className = isBad ? "score-popup score-popup-bad" : "score-popup";
  popup.textContent = text;
  hole.appendChild(popup);
  popup.addEventListener("animationend", () => popup.remove());
}

function resetTarget(index) {
  const target = getTargetButton(index);
  if (!target) return;

  target.classList.remove("up", "hit", "is-decoy");
  target.innerHTML = MOLE_HTML;
  target.setAttribute("aria-label", `穴 ${index + 1}`);
}

function hideTarget(index, missed = false) {
  const target = getTargetButton(index);
  if (!target) return;

  if (missed && target.classList.contains("up")) {
    sound.playMiss();
  }

  resetTarget(index);

  if (activeHoleIndex === index) {
    activeHoleIndex = null;
    activeTargetType = null;
  }
}

function pickSpawnType() {
  if (Math.random() < DECOY_CHANCE) {
    return DECOY_TYPES[Math.floor(Math.random() * DECOY_TYPES.length)];
  }

  return { kind: "mole", html: MOLE_HTML, label: "モグラ" };
}

function showTarget(index) {
  if (!isPlaying || activeHoleIndex !== null) return;

  const target = getTargetButton(index);
  if (!target) return;

  const spawn = pickSpawnType();
  activeHoleIndex = index;
  activeTargetType = spawn.kind;

  target.classList.toggle("is-decoy", spawn.kind !== "mole");
  target.innerHTML = spawn.html;
  target.setAttribute("aria-label", `穴 ${index + 1} の${spawn.label}`);
  target.classList.add("up");
  sound.playPop();

  const showTime =
    MIN_SHOW_TIME + Math.random() * (MAX_SHOW_TIME - MIN_SHOW_TIME);

  hideTimeoutId = window.setTimeout(() => {
    hideTarget(index, true);
    scheduleNextTarget();
  }, showTime);
}

function scheduleNextTarget() {
  if (!isPlaying) return;

  const delay =
    MIN_SPAWN_DELAY + Math.random() * (MAX_SPAWN_DELAY - MIN_SPAWN_DELAY);

  spawnTimeoutId = window.setTimeout(spawnRandomTarget, delay);
}

function spawnRandomTarget() {
  if (!isPlaying || activeHoleIndex !== null) return;

  const index = Math.floor(Math.random() * HOLE_COUNT);
  showTarget(index);
}

function whackTarget(index) {
  if (!isPlaying || activeHoleIndex !== index) return;

  const target = getTargetButton(index);
  if (!target || !target.classList.contains("up")) return;

  window.clearTimeout(hideTimeoutId);
  hideTimeoutId = null;

  target.classList.add("hit");

  if (activeTargetType === "mole") {
    score += POINTS_PER_HIT;
    updateScoreDisplay();
    showPopup(index, `+${POINTS_PER_HIT}`);
    sound.playHit();
  } else {
    score -= PENALTY_POINTS;
    updateScoreDisplay();
    showPopup(index, `-${PENALTY_POINTS}`, true);
    sound.playBad();
  }

  activeHoleIndex = null;
  activeTargetType = null;

  window.setTimeout(() => {
    hideTarget(index);
    scheduleNextTarget();
  }, 180);
}

function resetBoardVisuals() {
  for (let i = 0; i < HOLE_COUNT; i++) {
    hideTarget(i);
  }
  board.classList.remove("game-over");
}

function clearTimers() {
  window.clearInterval(timerId);
  window.clearTimeout(spawnTimeoutId);
  window.clearTimeout(hideTimeoutId);
  timerId = null;
  spawnTimeoutId = null;
  hideTimeoutId = null;
}

function setGameControlsVisible(visible) {
  replayBtn.classList.toggle("is-hidden", !visible);
  titleBtn.classList.toggle("is-hidden", !visible);
}

function showStartScreen() {
  isPlaying = false;
  activeHoleIndex = null;
  activeTargetType = null;
  clearTimers();

  startScreen.classList.remove("is-hidden");
  gameScreen.classList.add("is-hidden");
  gameScreen.hidden = true;
}

function showGameScreen() {
  sound.init();

  if (!boardCreated) {
    createBoard();
  }

  startScreen.classList.add("is-hidden");
  gameScreen.classList.remove("is-hidden");
  gameScreen.hidden = false;
  setGameControlsVisible(false);
  startGame();
}

function endGame() {
  isPlaying = false;
  activeHoleIndex = null;
  activeTargetType = null;
  clearTimers();
  resetBoardVisuals();
  board.classList.add("game-over");
  setGameControlsVisible(true);
  setMessage(`終了！ 最終スコア: ${score} 点`);
  sound.playEnd();
}

function startGame() {
  clearTimers();
  resetBoardVisuals();

  score = 0;
  timeLeft = GAME_DURATION;
  isPlaying = true;
  activeHoleIndex = null;
  activeTargetType = null;

  updateScoreDisplay();
  updateTimeDisplay();
  setGameControlsVisible(false);
  setMessage("茶色いモグラだけをたたこう！");
  sound.playStart();

  timerId = window.setInterval(() => {
    timeLeft -= 1;
    updateTimeDisplay();

    if (timeLeft <= 0) {
      endGame();
    }
  }, 1000);

  scheduleNextTarget();
}

enterGameBtn.addEventListener("click", showGameScreen);
replayBtn.addEventListener("click", startGame);
titleBtn.addEventListener("click", showStartScreen);

showStartScreen();
