"use strict";

const $ = (id) => document.getElementById(id);
const DATA_URL = chrome.runtime.getURL("voices.json");
const CONTROL_NAMES = ["warmth", "presence", "air", "drive"];

let VOICES = [];
let categories = ["All"];
let selected = null;
let activeCategory = "All";
let searchTerm = "";
let stream = null;
let audioContext = null;
let audioNodes = null;
let monitorDestination = null;
let monitorOn = false;
let animationFrame = 0;
let favorites = new Set();
let starting = false;

function setStatus(message) {
  const status = $("mic-status");
  if (status) status.textContent = message;
}

function escapeHTML(value) {
  return String(value ?? "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[char]);
}

function safeProfile(voice) {
  const profile = voice && voice.profile ? voice.profile : {};
  return {
    warmth: Number.isFinite(Number(profile.warmth)) ? Number(profile.warmth) : 50,
    presence: Number.isFinite(Number(profile.presence)) ? Number(profile.presence) : 50,
    air: Number.isFinite(Number(profile.air)) ? Number(profile.air) : 50,
    drive: Number.isFinite(Number(profile.drive)) ? Number(profile.drive) : 0
  };
}

function card(voice) {
  const id = escapeHTML(voice.id);
  const name = escapeHTML(voice.name);
  const description = escapeHTML(voice.description || "Voice style preset");
  const category = escapeHTML(voice.category || "Other");
  const initial = escapeHTML((voice.name || "?").slice(0, 1));
  const isFavorite = favorites.has(voice.id);
  return '<article class="voice-card">' +
    '<div class="card-top"><span class="glyph">' + initial + '</span>' +
    '<button class="star ' + (isFavorite ? "on" : "") + '" data-star="' + id +
    '" aria-label="' + (isFavorite ? "Remove favourite" : "Add favourite") +
    '" aria-pressed="' + String(isFavorite) + '">★</button></div>' +
    '<h3>' + name + '</h3><p>' + description + '</p>' +
    '<div class="card-bottom"><span class="category">' + category +
    '</span><button class="use" data-use="' + id + '">Use style</button></div></article>';
}

function renderFilters() {
  const target = $("filters");
  if (!target) return;
  target.innerHTML = categories.map((category) =>
    '<button class="filter ' + (activeCategory === category ? "active" : "") +
    '" data-category="' + escapeHTML(category) + '">' +
    escapeHTML(category) + '</button>'
  ).join("");
}

function getVisibleVoices() {
  return VOICES.filter((voice) => {
    const categoryMatch = activeCategory === "All" || voice.category === activeCategory;
    const tags = Array.isArray(voice.tags) ? voice.tags.join(" ") : "";
    const searchable = [voice.name, voice.description, tags].join(" ").toLowerCase();
    return categoryMatch && (!searchTerm || searchable.includes(searchTerm));
  });
}

function renderLibrary() {
  const target = $("library-grid");
  if (!target) return;
  const list = getVisibleVoices();
  target.innerHTML = list.map(card).join("") ||
    '<p class="empty-state">No styles found. Try another search or category.</p>';
}

function renderQuick() {
  const target = $("quick-grid");
  if (!target) return;
  const preferred = VOICES.filter((voice) =>
    ["Streamer", "Narrator", "Professional", "Creative"].includes(voice.category)
  );
  target.innerHTML = preferred.slice(0, 6).map(card).join("") ||
    '<p class="empty-state">No quick picks are available.</p>';
}

function renderSaved() {
  const target = $("saved-grid");
  if (!target) return;
  const saved = VOICES.filter((voice) => favorites.has(voice.id));
  target.innerHTML = saved.map(card).join("") ||
    '<p class="empty-state">No favourites yet. Star a style to save it here.</p>';
}

function showTab(tab) {
  const validTabs = ["studio", "library", "saved"];
  if (!validTabs.includes(tab)) return;

  document.querySelectorAll(".page").forEach((page) => {
    page.classList.toggle("active", page.id === tab);
  });
  document.querySelectorAll(".nav").forEach((button) => {
    button.classList.toggle("active", button.dataset.tab === tab);
  });

  const crumb = $("crumb");
  const title = $("page-title");
  if (crumb) crumb.textContent = tab.toUpperCase();
  if (title) {
    const labels = { studio: "Voice Studio", library: "Voice Library", saved: "Favourites" };
    title.textContent = labels[tab] + ".";
  }
}

function makeCurve(amount) {
  const curve = new Float32Array(2048);
  const drive = 1 + Math.max(0, Math.min(100, Number(amount) || 0)) / 13;
  const normalizer = Math.tanh(drive) || 1;
  for (let index = 0; index < curve.length; index += 1) {
    const x = (index * 2) / (curve.length - 1) - 1;
    curve[index] = Math.tanh(x * drive) / normalizer;
  }
  return curve;
}

function updateAudio(key, value) {
  if (!audioNodes) return;
  const amount = Math.max(0, Math.min(100, Number(value) || 0));
  if (key === "warmth") audioNodes.low.gain.setTargetAtTime((amount - 50) * 0.16, audioContext.currentTime, 0.015);
  if (key === "presence") audioNodes.mid.gain.setTargetAtTime((amount - 50) * 0.14, audioContext.currentTime, 0.015);
  if (key === "air") audioNodes.high.gain.setTargetAtTime((amount - 50) * 0.13, audioContext.currentTime, 0.015);
  if (key === "drive") audioNodes.shaper.curve = makeCurve(amount);
}

function selectVoice(voice, openStudio) {
  if (!voice) return;
  selected = voice;
  const profile = safeProfile(voice);
  const name = $("selected-name");
  const description = $("selected-desc");
  if (name) name.textContent = voice.name || "Untitled style";
  if (description) description.textContent = voice.description || "Voice style preset";
  CONTROL_NAMES.forEach((key) => {
    const slider = $(key);
    const output = $(key + "-v");
    if (slider) slider.value = profile[key];
    if (output) output.textContent = String(profile[key]);
    updateAudio(key, profile[key]);
  });
  if (openStudio) showTab("studio");
}

async function loadVoices() {
  const response = await fetch(DATA_URL);
  if (!response.ok) throw new Error("Could not load voices.json (HTTP " + response.status + ")");
  const data = await response.json();
  if (!data || !Array.isArray(data.voices) || data.voices.length === 0) {
    throw new Error("voices.json does not contain a valid voices array");
  }

  VOICES = data.voices.filter((voice) =>
    voice && typeof voice.id === "string" && typeof voice.name === "string"
  );
  if (VOICES.length === 0) throw new Error("No valid voice entries were found");

  categories = ["All", ...new Set(VOICES.map((voice) => voice.category).filter(Boolean))];

  const count = String(VOICES.length);
  if ($("nav-count")) $("nav-count").textContent = count;
  if ($("voice-total")) $("voice-total").textContent = count;

  renderFilters();
  renderLibrary();
  renderQuick();
  renderSaved();
  selectVoice(VOICES[0], false);
}

async function persistFavorites() {
  try {
    await chrome.storage.local.set({ favorites: Array.from(favorites) });
  } catch (error) {
    console.error("Could not save favourites:", error);
    setStatus("Could not save favourites: " + error.message);
  }
}

async function startMic() {
  if (starting || stream) return;
  starting = true;
  const startButton = $("start");
  if (startButton) startButton.disabled = true;

  try {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      throw new Error("Microphone access is unavailable. Open the extension side panel in a supported Chrome version.");
    }

    stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: false
      }
    });

    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) throw new Error("Web Audio API is not supported in this browser.");

    audioContext = new AudioContextClass();
    await audioContext.resume();

    const source = audioContext.createMediaStreamSource(stream);
    const low = audioContext.createBiquadFilter();
    const mid = audioContext.createBiquadFilter();
    const high = audioContext.createBiquadFilter();
    const shaper = audioContext.createWaveShaper();
    const gain = audioContext.createGain();
    const analyser = audioContext.createAnalyser();

    low.type = "lowshelf";
    low.frequency.value = 160;
    mid.type = "peaking";
    mid.frequency.value = 2800;
    mid.Q.value = 0.8;
    high.type = "highshelf";
    high.frequency.value = 8000;
    shaper.oversample = "2x";
    gain.gain.value = 0.7;
    analyser.fftSize = 1024;
    analyser.smoothingTimeConstant = 0.8;

    source.connect(low);
    low.connect(mid);
    mid.connect(high);
    high.connect(shaper);
    shaper.connect(gain);
    gain.connect(analyser);

    audioNodes = { source, low, mid, high, shaper, gain, analyser };

    if (selected) {
      const profile = safeProfile(selected);
      CONTROL_NAMES.forEach((key) => updateAudio(key, profile[key]));
    }

    if (startButton) startButton.textContent = "■ Stop microphone";
    if ($("monitor")) $("monitor").disabled = false;
    setStatus("Microphone active · processed locally in this tab");
    drawScope();
  } catch (error) {
    console.error("Microphone start failed:", error);
    setStatus("Microphone unavailable: " + (error.message || String(error)));
    await stopMic(false);
  } finally {
    starting = false;
    if (startButton) startButton.disabled = false;
  }
}

async function stopMic(updateStatus) {
  if (animationFrame) cancelAnimationFrame(animationFrame);
  animationFrame = 0;

  const audioElement = $("monitor-audio");
  if (audioElement) {
    audioElement.pause();
    audioElement.srcObject = null;
  }

  if (audioNodes) {
    Object.values(audioNodes).forEach((node) => {
      try { node.disconnect(); } catch (_) {}
    });
  }
  audioNodes = null;
  monitorDestination = null;
  monitorOn = false;

  if (stream) {
    stream.getTracks().forEach((track) => track.stop());
    stream = null;
  }

  if (audioContext) {
    const oldContext = audioContext;
    audioContext = null;
    try { await oldContext.close(); } catch (_) {}
  }

  const monitorButton = $("monitor");
  const startButton = $("start");
  if (monitorButton) {
    monitorButton.disabled = true;
    monitorButton.textContent = "Monitor: OFF";
  }
  if (startButton) startButton.textContent = "▶ Start microphone";
  if (updateStatus !== false) setStatus("Microphone stopped · nothing is being captured");
}

function drawScope() {
  const canvas = $("scope");
  if (!canvas || !audioNodes) return;
  const context = canvas.getContext("2d");
  if (!context) return;

  const analyser = audioNodes.analyser;
  const data = new Uint8Array(analyser.fftSize);

  const frame = () => {
    if (!audioNodes || !canvas.isConnected) {
      animationFrame = 0;
      return;
    }
    animationFrame = requestAnimationFrame(frame);
    analyser.getByteTimeDomainData(data);
    context.clearRect(0, 0, canvas.width, canvas.height);
    context.beginPath();
    for (let index = 0; index < data.length; index += 1) {
      const x = (index / (data.length - 1)) * canvas.width;
      const y = (data[index] / 255) * canvas.height;
      if (index === 0) context.moveTo(x, y);
      else context.lineTo(x, y);
    }
    context.strokeStyle = "#c9f36b";
    context.lineWidth = 2;
    context.stroke();
  };
  frame();
}

async function toggleMonitor() {
  if (!audioNodes || !audioContext) return;
  const button = $("monitor");
  const audioElement = $("monitor-audio");

  try {
    if (!monitorOn) {
      await audioContext.resume();
      monitorDestination = audioContext.createMediaStreamDestination();
      audioNodes.gain.connect(monitorDestination);
      audioElement.srcObject = monitorDestination.stream;
      await audioElement.play();
      monitorOn = true;
      if (button) button.textContent = "Monitor: ON";
      setStatus("Microphone active · monitoring through selected output");
    } else {
      audioNodes.gain.disconnect(monitorDestination);
      audioElement.pause();
      audioElement.srcObject = null;
      monitorDestination = null;
      monitorOn = false;
      if (button) button.textContent = "Monitor: OFF";
      setStatus("Microphone active · monitoring off");
    }
  } catch (error) {
    console.error("Monitor toggle failed:", error);
    if (monitorDestination && audioNodes) {
      try { audioNodes.gain.disconnect(monitorDestination); } catch (_) {}
    }
    monitorDestination = null;
    monitorOn = false;
    if (audioElement) {
      audioElement.pause();
      audioElement.srcObject = null;
    }
    if (button) button.textContent = "Monitor: OFF";
    setStatus("Monitor could not start: " + (error.message || String(error)));
  }
}

document.addEventListener("click", async (event) => {
  const target = event.target instanceof Element ? event.target : null;
  if (!target) return;

  const tabButton = target.closest("[data-tab]");
  if (tabButton) showTab(tabButton.dataset.tab);

  const goButton = target.closest("[data-go]");
  if (goButton) showTab(goButton.dataset.go);

  const categoryButton = target.closest("[data-category]");
  if (categoryButton) {
    activeCategory = categoryButton.dataset.category || "All";
    renderFilters();
    renderLibrary();
  }

  const useButton = target.closest("[data-use]");
  if (useButton) {
    const voice = VOICES.find((item) => item.id === useButton.dataset.use);
    if (voice) selectVoice(voice, true);
  }

  const starButton = target.closest("[data-star]");
  if (starButton) {
    const id = starButton.dataset.star;
    if (favorites.has(id)) favorites.delete(id);
    else favorites.add(id);
    await persistFavorites();
    renderLibrary();
    renderQuick();
    renderSaved();
  }
});

if ($("search")) {
  $("search").addEventListener("input", (event) => {
    searchTerm = event.target.value.toLowerCase().trim();
    renderLibrary();
  });
}

CONTROL_NAMES.forEach((key) => {
  const slider = $(key);
  if (!slider) return;
  slider.addEventListener("input", (event) => {
    const value = event.target.value;
    const output = $(key + "-v");
    if (output) output.textContent = value;
    updateAudio(key, value);
  });
});

if ($("start")) {
  $("start").addEventListener("click", () => {
    if (stream) stopMic();
    else startMic();
  });
}
if ($("monitor")) $("monitor").addEventListener("click", toggleMonitor);

async function initialize() {
  try {
    const stored = await chrome.storage.local.get({ favorites: [] });
    favorites = new Set(Array.isArray(stored.favorites) ? stored.favorites : []);
    await loadVoices();
  } catch (error) {
    console.error("VOXEL initialization failed:", error);
    setStatus("Startup error: " + (error.message || String(error)));
    const library = $("library-grid");
    if (library) library.innerHTML = '<p class="empty-state">Could not load the voice library. Check extension files and reload the extension.</p>';
  }
}

window.addEventListener("pagehide", () => {
  stopMic(false);
});

initialize();
