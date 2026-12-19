(function () {
  "use strict";

  const state = {
    voices: [],
    selectedVoice: "studio-neutral",
    category: "All",
    search: "",
    favorites: new Set(JSON.parse(localStorage.getItem("voxel-favorites") || "[]")),
    stream: null,
    context: null,
    nodes: null,
    analyser: null,
    animation: 0,
    monitor: false,
    settings: {},
    mixer: { warmth: 50, presence: 50, air: 45, drive: 8, output: 65 }
  };

  const $ = (id) => document.getElementById(id);
  const viewNames = {
    dashboard: "Studio", voices: "Voice library", mixer: "Audio mixer",
    models: "AI models", favorites: "Favourites", settings: "Settings"
  };

  function toast(message) {
    const el = $("toast");
    el.textContent = message;
    el.classList.add("show");
    window.clearTimeout(toast.timer);
    toast.timer = window.setTimeout(() => el.classList.remove("show"), 2600);
  }

  async function api(path, options) {
    const response = await fetch(path, options || {});
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || data.message || "Request failed");
    return data;
  }

  function escapeHtml(value) {
    return String(value).replace(/[&<>"']/g, (char) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    })[char]);
  }

  function currentVoice() {
    return state.voices.find((voice) => voice.id === state.selectedVoice) || state.voices[0];
  }

  function saveFavorites() {
    localStorage.setItem("voxel-favorites", JSON.stringify(Array.from(state.favorites)));
  }

  function renderVoiceCard(voice) {
    const selected = voice.id === state.selectedVoice;
    const favorite = state.favorites.has(voice.id);
    const tags = (voice.tags || []).slice(0, 3).map((tag) => "<span>" + escapeHtml(tag) + "</span>").join("");
    return '<article class="voice-card ' + (selected ? "selected" : "") + '" data-voice="' + escapeHtml(voice.id) + '">' +
      '<div class="voice-card-top"><div class="voice-symbol">' + escapeHtml(voice.symbol || "V") + '</div><span class="voice-category">' + escapeHtml(voice.category) + '</span>' +
      '<button class="favorite-button ' + (favorite ? "saved" : "") + '" data-favorite="' + escapeHtml(voice.id) + '" aria-label="Toggle favourite">' + (favorite ? "★" : "☆") + '</button></div>' +
      '<h3>' + escapeHtml(voice.name) + '</h3><p>' + escapeHtml(voice.description) + '</p><div class="voice-tags">' + tags + '</div>' +
      '<div class="voice-card-bottom"><small>STYLE PROFILE</small><button class="use-voice" data-use="' + escapeHtml(voice.id) + '">' + (selected ? "SELECTED ✓" : "USE STYLE →") + '</button></div></article>';
  }

  function renderFeatured() {
    const chosen = state.voices.filter((voice) => ["studio-neutral", "bright-host", "warm-narrator", "broadcast-clean"].includes(voice.id));
    $("featured-voices").innerHTML = chosen.map(renderVoiceCard).join("");
  }

  function renderFilters() {
    const categories = ["All"].concat(Array.from(new Set(state.voices.map((voice) => voice.category))).sort());
    $("voice-filters").innerHTML = categories.map((category) =>
      '<button class="filter-chip ' + (state.category === category ? "selected" : "") + '" data-category="' + escapeHtml(category) + '">' + escapeHtml(category) + '</button>'
    ).join("");
  }

  function renderLibrary() {
    const query = state.search.toLowerCase();
    const filtered = state.voices.filter((voice) => {
      const categoryMatch = state.category === "All" || voice.category === state.category;
      const haystack = [voice.name, voice.category, voice.description].concat(voice.tags || []).join(" ").toLowerCase();
      return categoryMatch && haystack.includes(query);
    });
    $("voice-grid").innerHTML = filtered.map(renderVoiceCard).join("");
    $("voice-empty").classList.toggle("hidden", filtered.length > 0);
    $("library-total").textContent = state.voices.length + " STYLES";
    $("voice-count").textContent = String(state.voices.length);
  }

  function renderFavorites() {
    const items = state.voices.filter((voice) => state.favorites.has(voice.id));
    $("favorite-grid").innerHTML = items.map(renderVoiceCard).join("");
    $("favorite-empty").classList.toggle("hidden", items.length > 0);
  }

  function selectVoice(id) {
    const found = state.voices.find((voice) => voice.id === id);
    if (!found) return;
    state.selectedVoice = id;
    $("metric-voice").textContent = found.name;
    $("metric-category").textContent = found.category + " · " + found.description;
    if (found.profile) {
      state.mixer.warmth = found.profile.warmth;
      state.mixer.presence = found.profile.presence;
      state.mixer.air = found.profile.air;
      state.mixer.drive = found.profile.drive;
      syncMixerControls();
      applyAudioSettings();
    }
    renderFeatured();
    renderLibrary();
    renderFavorites();
    api("/api/settings", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ selected_voice: id }) }).catch(() => {});
    toast(found.name + " selected");
  }

  function toggleFavorite(id) {
    if (state.favorites.has(id)) state.favorites.delete(id);
    else state.favorites.add(id);
    saveFavorites();
    renderFeatured();
    renderLibrary();
    renderFavorites();
  }

  function navigate(view) {
    if (!viewNames[view]) return;
    document.querySelectorAll(".view").forEach((el) => el.classList.remove("active-view"));
    const target = $("view-" + view);
    if (target) target.classList.add("active-view");
    document.querySelectorAll(".nav-item[data-view]").forEach((el) => el.classList.toggle("active", el.dataset.view === view));
    $("crumb-label").textContent = viewNames[view];
    if (view === "models") refreshModels();
    if (view === "settings") refreshSettings();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function makeDistortionCurve(amount) {
    const samples = 44100;
    const curve = new Float32Array(samples);
    const k = amount * 120;
    for (let i = 0; i < samples; i++) {
      const x = (i * 2) / samples - 1;
      curve[i] = k === 0 ? x : ((3 + k) * x * 20 * (Math.PI / 180)) / (Math.PI + k * Math.abs(x));
    }
    return curve;
  }

  function applyAudioSettings() {
    const n = state.nodes;
    if (!n) return;
    const m = state.mixer;
    n.lowShelf.gain.value = (m.warmth - 50) * 0.18;
    n.presence.frequency.value = 1900 + (m.presence * 34);
    n.presence.gain.value = (m.presence - 50) * 0.13;
    n.highShelf.gain.value = (m.air - 45) * 0.17;
    n.shaper.curve = makeDistortionCurve(m.drive / 100);
    n.master.gain.value = state.monitor ? (m.output / 100) * 0.72 : 0;
    n.compressor.threshold.value = -25 + (m.presence * 0.06);
  }

  async function refreshDevices() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) return;
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      const output = $("output-device");
      const selected = output.value;
      const outputs = devices.filter((device) => device.kind === "audiooutput");
      output.innerHTML = '<option value="">System default</option>' + outputs.map((device, index) =>
        '<option value="' + escapeHtml(device.deviceId) + '">' + escapeHtml(device.label || ("Audio output " + (index + 1))) + '</option>'
      ).join("");
      if (outputs.some((device) => device.deviceId === selected)) output.value = selected;
    } catch (_) {}
  }

  async function changeOutput() {
    const audio = $("monitor-audio");
    if (typeof audio.setSinkId !== "function") {
      toast("This browser does not support output-device selection");
      return;
    }
    try {
      await audio.setSinkId($("output-device").value || "default");
      toast("Monitor output device updated");
    } catch (error) {
      toast("Could not select that output device: " + error.message);
    }
  }

  async function startMicrophone() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      toast("Microphone capture is not available in this browser");
      return;
    }
    try {
      state.stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false }
      });
      const AudioContextClass = window.AudioContext || window.webkitAudioContext;
      state.context = new AudioContextClass({ latencyHint: "interactive" });
      await state.context.resume();
      const ctx = state.context;
      const source = ctx.createMediaStreamSource(state.stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 1024;
      const highPass = ctx.createBiquadFilter();
      highPass.type = "highpass";
      highPass.frequency.value = 75;
      const lowShelf = ctx.createBiquadFilter();
      lowShelf.type = "lowshelf";
      lowShelf.frequency.value = 180;
      const presence = ctx.createBiquadFilter();
      presence.type = "peaking";
      presence.Q.value = 0.85;
      const highShelf = ctx.createBiquadFilter();
      highShelf.type = "highshelf";
      highShelf.frequency.value = 6500;
      const shaper = ctx.createWaveShaper();
      shaper.oversample = "2x";
      const compressor = ctx.createDynamicsCompressor();
      compressor.ratio.value = 2.5;
      compressor.attack.value = 0.006;
      compressor.release.value = 0.14;
      const master = ctx.createGain();
      const output = ctx.createMediaStreamDestination();
      source.connect(analyser);
      source.connect(highPass);
      highPass.connect(lowShelf);
      lowShelf.connect(presence);
      presence.connect(highShelf);
      highShelf.connect(shaper);
      shaper.connect(compressor);
      compressor.connect(master);
      master.connect(output);
      $("monitor-audio").srcObject = output.stream;
      state.nodes = { source, analyser, highPass, lowShelf, presence, highShelf, shaper, compressor, master, output };
      state.analyser = analyser;
      state.monitor = $("monitor-toggle").getAttribute("aria-pressed") === "true";
      applyAudioSettings();
      await refreshDevices();
      if (state.monitor) await $("monitor-audio").play();
      setMicUi(true);
      drawWaveform();
      toast("Microphone connected");
    } catch (error) {
      stopMicrophone();
      toast("Microphone could not start: " + error.message);
    }
  }

  function setMicUi(active) {
    $("mic-button-label").textContent = active ? "Stop microphone" : "Start microphone";
    $("mic-toggle").classList.toggle("is-active", active);
    $("mic-dot").classList.toggle("on", active);
    $("mic-status").textContent = active ? "Microphone connected · local processing" : "Microphone is off";
    $("metric-mic").textContent = active ? "Connected" : "Not connected";
    $("metric-mic-sub").textContent = active ? "Live input stream active" : "Grant microphone permission to begin";
  }

  function stopMicrophone() {
    cancelAnimationFrame(state.animation);
    if (state.stream) state.stream.getTracks().forEach((track) => track.stop());
    if (state.context) state.context.close().catch(() => {});
    state.stream = null;
    state.context = null;
    state.nodes = null;
    state.analyser = null;
    $("monitor-audio").pause();
    $("monitor-audio").srcObject = null;
    setMicUi(false);
    drawIdleWaveform();
  }

  function drawIdleWaveform() {
    const canvas = $("waveform");
    const ctx = canvas.getContext("2d");
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.beginPath();
    ctx.moveTo(0, canvas.height / 2);
    ctx.lineTo(canvas.width, canvas.height / 2);
    ctx.strokeStyle = "rgba(198,243,106,.32)";
    ctx.lineWidth = 1.2;
    ctx.stroke();
  }

  function drawWaveform() {
    const canvas = $("waveform");
    const ctx = canvas.getContext("2d");
    const buffer = new Uint8Array(state.analyser.fftSize);
    function frame() {
      if (!state.analyser) return;
      state.analyser.getByteTimeDomainData(buffer);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.beginPath();
      const step = canvas.width / buffer.length;
      for (let i = 0; i < buffer.length; i++) {
        const y = (buffer[i] / 128) * canvas.height / 2;
        if (i === 0) ctx.moveTo(0, y);
        else ctx.lineTo(i * step, y);
      }
      ctx.strokeStyle = "rgba(198,243,106,.85)";
      ctx.lineWidth = 1.5;
      ctx.shadowBlur = 11;
      ctx.shadowColor = "rgba(198,243,106,.42)";
      ctx.stroke();
      ctx.shadowBlur = 0;
      state.animation = requestAnimationFrame(frame);
    }
    frame();
  }

  async function toggleMonitor() {
    state.monitor = !state.monitor;
    $("monitor-toggle").setAttribute("aria-pressed", state.monitor ? "true" : "false");
    $("monitor-state").textContent = state.monitor ? "ON" : "OFF";
    if (state.nodes) {
      applyAudioSettings();
      if (state.monitor) {
        try { await $("monitor-audio").play(); } catch (_) { toast("Press Start microphone to activate monitoring"); }
      } else {
        $("monitor-audio").pause();
      }
    }
    toast(state.monitor ? "Monitor enabled — check for feedback" : "Monitor muted");
  }

  function syncMixerControls() {
    const mapping = [
      ["warmth", "warmth-value", "warmth"], ["presence", "presence-value", "presence"],
      ["air", "air-value", "air"], ["drive", "drive-value", "drive"], ["output-level", "output-level-value", "output"]
    ];
    mapping.forEach(([inputId, outputId, key]) => {
      $(inputId).value = state.mixer[key];
      $(outputId).textContent = state.mixer[key] + "%";
      updateRangeBackground($(inputId));
    });
  }

  function updateRangeBackground(input) {
    const min = Number(input.min || 0);
    const max = Number(input.max || 100);
    const percentage = ((Number(input.value) - min) / (max - min)) * 100;
    input.style.background = "linear-gradient(90deg, #c6f36a " + percentage + "%, #424750 " + percentage + "%)";
  }

  function bindMixer() {
    const mapping = [
      ["warmth", "warmth"], ["presence", "presence"], ["air", "air"],
      ["drive", "drive"], ["output-level", "output"]
    ];
    mapping.forEach(([inputId, key]) => {
      $(inputId).addEventListener("input", (event) => {
        state.mixer[key] = Number(event.target.value);
        $(inputId + "-value").textContent = event.target.value + "%";
        updateRangeBackground(event.target);
        applyAudioSettings();
      });
    });
    $("reset-mixer").addEventListener("click", () => {
      state.mixer = { warmth: 50, presence: 50, air: 45, drive: 8, output: 65 };
      syncMixerControls();
      applyAudioSettings();
      toast("Mixer reset");
    });
  }

  async function loadStatus() {
    try {
      const status = await api("/api/status");
      $("metric-rvc").textContent = status.rvc_connected ? "Bridge reachable" : "Not connected";
      $("metric-models").textContent = status.model_files + " local model file(s) detected";
      $("model-state-text").textContent = status.rvc_connected ? "HEALTH CHECK OK" : "BRIDGE OFFLINE";
      $("settings-backend").textContent = status.rvc_backend_url || "Not configured";
      if (status.rvc_backend_url) $("backend-url").value = status.rvc_backend_url;
    } catch (_) {
      $("metric-rvc").textContent = "Unavailable";
    }
  }

  async function refreshModels() {
    try {
      const result = await api("/api/models");
      $("model-count").textContent = result.models.length + " FILES";
      $("model-directory").textContent = result.directory;
      $("model-file-list").innerHTML = result.models.length ? result.models.map((model) =>
        '<div class="model-file"><span class="file-type">' + escapeHtml(model.type) + '</span><strong>' + escapeHtml(model.name) + '</strong><small>' + formatBytes(model.size_bytes) + '</small></div>'
      ).join("") : '<div class="file-empty">No model files detected yet.</div>';
      await loadStatus();
    } catch (error) {
      toast("Could not refresh model inventory: " + error.message);
    }
  }

  async function refreshSettings() {
    try {
      const settings = await api("/api/settings");
      $("backend-url").value = settings.rvc_backend_url || "";
      $("monitor-default").checked = !!settings.monitor_enabled;
      state.monitor = !!settings.monitor_enabled;
      $("monitor-toggle").setAttribute("aria-pressed", state.monitor ? "true" : "false");
      $("monitor-state").textContent = state.monitor ? "ON" : "OFF";
      $("settings-backend").textContent = settings.rvc_backend_url || "Not configured";
    } catch (_) {}
  }

  function formatBytes(bytes) {
    if (bytes < 1024) return bytes + " B";
    if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + " KB";
    return (bytes / 1024 / 1024).toFixed(1) + " MB";
  }

  async function checkBackend() {
    const button = $("check-backend");
    const result = $("backend-result");
    const url = $("backend-url").value.trim();
    button.disabled = true;
    button.textContent = "Checking…";
    result.className = "field-help";
    result.textContent = "Checking the local /health endpoint…";
    try {
      const data = await api("/api/bridge/check", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ url }) });
      result.className = "field-help success";
      result.textContent = "Backend responded successfully. This confirms reachability only; inference compatibility still needs verification.";
      toast("Local backend is reachable");
    } catch (error) {
      result.className = "field-help error";
      result.textContent = error.message;
    } finally {
      button.disabled = false;
      button.textContent = "Check connection";
      await loadStatus();
    }
  }

  function bindEvents() {
    document.querySelectorAll("[data-view]").forEach((button) => button.addEventListener("click", () => navigate(button.dataset.view)));
    document.addEventListener("click", (event) => {
      const useButton = event.target.closest("[data-use]");
      const favoriteButton = event.target.closest("[data-favorite]");
      const card = event.target.closest(".voice-card");
      if (useButton) { selectVoice(useButton.dataset.use); navigate("dashboard"); return; }
      if (favoriteButton) { toggleFavorite(favoriteButton.dataset.favorite); return; }
      if (card && !event.target.closest("button")) selectVoice(card.dataset.voice);
    });
    $("voice-search").addEventListener("input", (event) => { state.search = event.target.value; renderLibrary(); });
    $("voice-filters").addEventListener("click", (event) => {
      const button = event.target.closest("[data-category]");
      if (!button) return;
      state.category = button.dataset.category;
      renderFilters();
      renderLibrary();
    });
    $("mic-toggle").addEventListener("click", () => state.stream ? stopMicrophone() : startMicrophone());
    $("monitor-toggle").addEventListener("click", toggleMonitor);
    $("refresh-status").addEventListener("click", () => { loadStatus(); refreshModels(); toast("Studio status refreshed"); });
    $("refresh-models").addEventListener("click", refreshModels);
    $("check-backend").addEventListener("click", checkBackend);
    $("output-device").addEventListener("change", changeOutput);
    $("monitor-default").addEventListener("change", async (event) => {
      await api("/api/settings", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ monitor_enabled: event.target.checked }) });
      if (!state.stream) {
        state.monitor = event.target.checked;
        $("monitor-toggle").setAttribute("aria-pressed", state.monitor ? "true" : "false");
        $("monitor-state").textContent = state.monitor ? "ON" : "OFF";
      }
      toast("Settings saved");
    });
    $("clear-preferences").addEventListener("click", () => {
      state.favorites.clear();
      saveFavorites();
      localStorage.removeItem("voxel-favorites");
      renderFavorites();
      state.mixer = { warmth: 50, presence: 50, air: 45, drive: 8, output: 65 };
      syncMixerControls();
      applyAudioSettings();
      toast("Browser preferences reset");
    });
    window.addEventListener("beforeunload", stopMicrophone);
  }

  async function init() {
    bindEvents();
    bindMixer();
    drawIdleWaveform();
    try {
      const data = await api("/api/voices");
      state.voices = data.voices || [];
      renderFilters();
      renderFeatured();
      renderLibrary();
      renderFavorites();
      await refreshSettings();
      if (state.settings.selected_voice) state.selectedVoice = state.settings.selected_voice;
      const settings = await api("/api/settings");
      if (settings.selected_voice) state.selectedVoice = settings.selected_voice;
      selectVoice(state.selectedVoice);
    } catch (error) {
      toast("Could not load voice library: " + error.message);
    }
    await loadStatus();
    await refreshDevices();
  }

  init();
})();