/* ========================
   Music Bitrate Blind Test
   — Auto-discovers songs from tracks/ directory
   ======================== */

// ── State ──
let SONGS = [];        // Populated dynamically
let rounds = [];       // { songIndex, bitrateIndex, guessedValue, correct }
let currentRound = 0;
let answered = false;
let playedBitrates = {}; // songIndex → Set of bitrate values already played

// ── DOM refs ──
const welcomeScreen = document.getElementById('welcome-screen');
const gameScreen    = document.getElementById('game-screen');
const resultsScreen = document.getElementById('results-screen');
const startBtn      = document.getElementById('start-btn');
const restartBtn    = document.getElementById('restart-btn');

const audio         = document.getElementById('audio-player');
const playBtn       = document.getElementById('play-btn');
const playIcon      = document.getElementById('play-icon');
const pauseIcon     = document.getElementById('pause-icon');
const seekSlider    = document.getElementById('seek-slider');
const seekProgress  = document.getElementById('seek-progress');
const currentTimeEl = document.getElementById('current-time');
const durationEl    = document.getElementById('duration');
const volumeSlider  = document.getElementById('volume-slider');

const songTitle     = document.getElementById('song-title');
const roundLabel    = document.getElementById('round-label');
const roundCounter  = document.getElementById('round-counter');
const progressFill  = document.getElementById('progress-fill');
const choicesGrid   = document.getElementById('choices-grid');

// ── Helpers ──
function shuffle(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function formatTime(sec) {
  if (isNaN(sec) || !isFinite(sec)) return '0:00';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${s.toString().padStart(2, '0')}`;
}

function showScreen(screen) {
  [welcomeScreen, gameScreen, resultsScreen].forEach(s => s.classList.remove('active'));
  requestAnimationFrame(() => screen.classList.add('active'));
}
// ── Load songs: try manifest.json first, fall back to directory listing ──
async function discoverSongs() {
  // Try manifest.json first (works on GitHub Pages and any static host)
  try {
    const resp = await fetch('tracks/manifest.json');
    if (resp.ok) {
      const data = await resp.json();
      if (data.songs && data.songs.length > 0) {
        return data.songs;
      }
    }
  } catch (e) {
    // manifest not available, fall back to directory listing
  }

  // Fallback: parse directory listing (works with http-server locally)
  return discoverSongsFromListing();
}

async function discoverSongsFromListing() {
  const songs = [];
  const parser = new DOMParser();

  const tracksResp = await fetch('tracks/');
  const tracksHtml = await tracksResp.text();

  const doc = parser.parseFromString(tracksHtml, 'text/html');
  const links = doc.querySelectorAll('a');

  const folders = [];
  for (const link of links) {
    const rawHref = link.getAttribute('href') || '';
    if (!rawHref.endsWith('/')) continue;
    if (rawHref === './../' || rawHref === '../' || rawHref === './' || rawHref === '/') continue;

    let folderName = rawHref.replace(/^\.\//, '').replace(/\/$/, '');
    folderName = decodeURIComponent(folderName);
    if (folderName) folders.push(folderName);
  }

  for (const folder of folders) {
    const encodedFolder = encodeURIComponent(folder);
    const folderResp = await fetch(`tracks/${encodedFolder}/`);
    const folderHtml = await folderResp.text();
    const folderDoc = parser.parseFromString(folderHtml, 'text/html');
    const fileLinks = folderDoc.querySelectorAll('a');

    const bitrates = [];
    for (const fLink of fileLinks) {
      const rawHref = fLink.getAttribute('href') || '';
      if (rawHref.endsWith('/')) continue;

      const fileName = decodeURIComponent(rawHref.replace(/^\.\//, ''));

      const match = fileName.match(/^(\d+)\.(mp3|flac|m4a|wav|ogg|aac|opus)$/i);
      if (match) {
        const value = parseInt(match[1]);
        const ext = match[2].toLowerCase();
        const isLossless = ['flac', 'wav'].includes(ext) || value >= 900;
        bitrates.push({
          value,
          file: fileName,
          label: isLossless ? 'Lossless' : String(value),
          unit: isLossless ? '' : 'kbps',
        });
      }
    }

    bitrates.sort((a, b) => a.value - b.value);

    if (bitrates.length > 0) {
      const displayName = folder.replace(/\s*-\s*/, ' — ');
      songs.push({
        name: displayName,
        folder: `tracks/${encodedFolder}`,
        bitrates,
      });
    }
  }

  return songs;
}

// ── Build Rounds ──
function buildRounds() {
  rounds = [];
  SONGS.forEach((song, songIdx) => {
    const shuffled = shuffle(song.bitrates.map((_, i) => i));
    shuffled.forEach(bitrateIdx => {
      rounds.push({ songIndex: songIdx, bitrateIndex: bitrateIdx, guessedValue: null, correct: false });
    });
  });
}

// ── Populate Welcome ──
function populateWelcome() {
  const trackList = document.querySelector('.track-list-preview');
  trackList.innerHTML = '';

  SONGS.forEach(song => {
    const item = document.createElement('div');
    item.className = 'track-preview-item';
    item.innerHTML = `
      <span class="track-dot"></span>
      <span>${song.name}</span>
      <span class="track-bitrate-count">${song.bitrates.length} bitrates</span>
    `;
    trackList.appendChild(item);
  });
}

// ── Load Round ──
function loadRound() {
  answered = false;
  const round = rounds[currentRound];
  const song  = SONGS[round.songIndex];
  const br    = song.bitrates[round.bitrateIndex];

  // Update header
  roundLabel.textContent   = `Round ${currentRound + 1}`;
  roundCounter.textContent = `${currentRound + 1} / ${rounds.length}`;
  progressFill.style.width = `${((currentRound) / rounds.length) * 100}%`;

  // Song title
  songTitle.textContent = song.name;

  // Load audio
  audio.pause();
  audio.src = `${song.folder}/${br.file}`;
  audio.load();
  updatePlayPause();

  // Reset seek
  seekSlider.value = 0;
  seekProgress.style.width = '0%';
  currentTimeEl.textContent = '0:00';
  durationEl.textContent = '0:00';

  // Build choices — show ALL bitrates for this song, gray out already-played ones
  choicesGrid.innerHTML = '';
  const played = playedBitrates[round.songIndex] || new Set();
  song.bitrates.forEach(b => {
    const btn = document.createElement('button');
    btn.className = 'choice-btn';
    btn.dataset.value = b.value;
    btn.innerHTML = `${b.label}${b.unit ? `<span class="bitrate-unit">${b.unit}</span>` : ''}`;
    if (played.has(b.value)) {
      btn.classList.add('played');
    }
    btn.addEventListener('click', () => handleGuess(b.value, btn));
    choicesGrid.appendChild(btn);
  });
}

// ── Handle Guess ──
function handleGuess(value, btn) {
  if (answered) return;
  answered = true;

  const round    = rounds[currentRound];
  const song     = SONGS[round.songIndex];
  const correct  = song.bitrates[round.bitrateIndex];
  const isRight  = value === correct.value;

  round.guessedValue = value;
  round.correct = isRight;

  // Mark this bitrate as played for the song
  if (!playedBitrates[round.songIndex]) playedBitrates[round.songIndex] = new Set();
  playedBitrates[round.songIndex].add(correct.value);

  // Highlight
  const allBtns = choicesGrid.querySelectorAll('.choice-btn');
  allBtns.forEach(b => {
    const v = parseInt(b.dataset.value);
    if (v === correct.value) {
      b.classList.add(isRight ? 'correct' : 'reveal');
    }
    if (v === value && !isRight) {
      b.classList.add('incorrect');
    }
    b.classList.add('disabled');
  });

  // Advance after delay
  setTimeout(() => {
    currentRound++;
    if (currentRound < rounds.length) {
      loadRound();
      audio.addEventListener('canplaythrough', function autoPlay() {
        audio.removeEventListener('canplaythrough', autoPlay);
        audio.play().catch(() => {});
        updatePlayPause();
      });
    } else {
      audio.pause();
      showResults();
    }
  }, 1400);
}

// ── Audio Player Controls ──
function updatePlayPause() {
  if (audio.paused) {
    playIcon.style.display  = 'block';
    pauseIcon.style.display = 'none';
  } else {
    playIcon.style.display  = 'none';
    pauseIcon.style.display = 'block';
  }
}

playBtn.addEventListener('click', () => {
  if (audio.paused) {
    audio.play().catch(() => {});
  } else {
    audio.pause();
  }
  updatePlayPause();
});

audio.addEventListener('play', updatePlayPause);
audio.addEventListener('pause', updatePlayPause);

audio.addEventListener('timeupdate', () => {
  if (!audio.duration) return;
  const pct = (audio.currentTime / audio.duration) * 100;
  seekProgress.style.width = `${pct}%`;
  seekSlider.value = (audio.currentTime / audio.duration) * 1000;
  currentTimeEl.textContent = formatTime(audio.currentTime);
});

audio.addEventListener('loadedmetadata', () => {
  durationEl.textContent = formatTime(audio.duration);
});

// Seek slider
let isSeeking = false;

seekSlider.addEventListener('input', () => {
  isSeeking = true;
  const pct = seekSlider.value / 1000;
  seekProgress.style.width = `${pct * 100}%`;
  if (audio.duration) {
    currentTimeEl.textContent = formatTime(pct * audio.duration);
  }
});

seekSlider.addEventListener('change', () => {
  if (audio.duration) {
    audio.currentTime = (seekSlider.value / 1000) * audio.duration;
  }
  isSeeking = false;
});

// Volume
volumeSlider.addEventListener('input', () => {
  audio.volume = volumeSlider.value / 100;
});
audio.volume = 0.8;

// ── Results ──
function showResults() {
  showScreen(resultsScreen);

  const totalCorrect = rounds.filter(r => r.correct).length;
  const total = rounds.length;
  const pct = totalCorrect / total;

  // Score ring animation
  const ring = document.getElementById('score-ring-fill');
  const circumference = 2 * Math.PI * 52;
  const offset = circumference * (1 - pct);
  setTimeout(() => {
    ring.style.transition = 'stroke-dashoffset 1.2s ease';
    ring.style.strokeDashoffset = offset;
  }, 100);

  document.getElementById('score-value').textContent = `${totalCorrect}/${total}`;

  const summaryEl = document.getElementById('score-summary');
  if (pct === 1) summaryEl.textContent = 'Perfect score! You have golden ears! 🎧';
  else if (pct >= 0.75) summaryEl.textContent = 'Impressive — you can really hear the difference!';
  else if (pct >= 0.5) summaryEl.textContent = 'Not bad! You have a decent ear for quality.';
  else summaryEl.textContent = "Tricky, isn't it? Most people struggle with this.";

  // Breakdown
  const breakdown = document.getElementById('results-breakdown');
  breakdown.innerHTML = '';

  SONGS.forEach((song, songIdx) => {
    const group = document.createElement('div');
    group.className = 'result-song-group';

    const title = document.createElement('div');
    title.className = 'result-song-title';
    title.textContent = song.name;
    group.appendChild(title);

    const songRounds = rounds.filter(r => r.songIndex === songIdx);
    songRounds.forEach(r => {
      const actual = song.bitrates[r.bitrateIndex];
      const guessedBr = song.bitrates.find(b => b.value === r.guessedValue);
      const guessedLabel = guessedBr ? (guessedBr.label + (guessedBr.unit ? ` ${guessedBr.unit}` : '')) : '—';
      const actualLabel  = actual.label + (actual.unit ? ` ${actual.unit}` : '');

      const item = document.createElement('div');
      item.className = 'result-item';
      item.innerHTML = `
        <div class="result-icon ${r.correct ? 'correct' : 'incorrect'}">${r.correct ? '✓' : '✗'}</div>
        <div class="result-detail">
          <div class="result-actual">Played: ${actualLabel}</div>
          <div class="result-guessed">You guessed: ${guessedLabel}</div>
        </div>
      `;
      group.appendChild(item);
    });

    breakdown.appendChild(group);
  });
}

// ── Start / Restart ──
startBtn.addEventListener('click', () => {
  playedBitrates = {};
  buildRounds();
  currentRound = 0;
  showScreen(gameScreen);
  loadRound();
});

restartBtn.addEventListener('click', () => {
  const ring = document.getElementById('score-ring-fill');
  ring.style.transition = 'none';
  ring.style.strokeDashoffset = 326.73;

  playedBitrates = {};
  buildRounds();
  currentRound = 0;
  showScreen(gameScreen);
  loadRound();
});

// ── Init: discover songs then populate welcome ──
(async () => {
  try {
    SONGS = await discoverSongs();
    if (SONGS.length === 0) {
      document.querySelector('.subtitle').textContent =
        'No songs found. Add folders with bitrate files (e.g. 128.mp3) to the tracks/ directory.';
      startBtn.disabled = true;
      startBtn.style.opacity = '0.4';
      return;
    }
    populateWelcome();
  } catch (err) {
    console.error('Failed to discover songs:', err);
    document.querySelector('.subtitle').textContent =
      'Error scanning tracks. Make sure you are running an HTTP server.';
  }
})();
