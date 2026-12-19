# VOXEL Voice Studio

A local-first voice studio starter with a dark studio dashboard, searchable sound-style library, live microphone monitoring, and a browser-based audio effects chain.

## What works in this build

- Local dashboard served from your own computer.
- Microphone capture using the browser MediaDevices API.
- Live waveform display.
- Real-time browser audio chain: high-pass filtering, warmth EQ, presence EQ, air EQ, soft saturation, dynamics compression, and monitor gain.
- 32 curated style profiles with search, category filters, and favourites.
- Monitor output device selection where supported by the browser.
- Local model-file inventory for `.pth`, `.index`, `.onnx`, and `.pt` files.
- Optional health check for a user-configured RVC backend running on localhost.
- No Python packages required.

## Important distinction: effects vs RVC

The bundled voice styles are **DSP presets**, not trained neural voice models. They adjust the microphone signal with Web Audio API filters and dynamics. They do not perform neural voice conversion, identity cloning, pitch shifting, or formant conversion.

This starter does not bundle RVC, Applio, model weights, or an inference server. The AI Models screen can inventory files in `models/` and check whether a local backend exposes `/health`. A successful health check proves reachability only; it does not prove inference compatibility. The actual conversion adapter must be connected to the exact API provided by the installed RVC runtime.

Use only voice models and recordings you have permission to use. Do not present a style preset as an actual person's voice.

## Requirements

- Python 3.9 or newer.
- A current desktop browser with microphone access and Web Audio API support.
- A microphone.
- Optional: a virtual audio output device if you need to route the monitored signal into another desktop application.

## Run on Windows

1. Download or clone this repository.
2. Double-click `run_windows.bat`.
3. Open [http://127.0.0.1:8765](http://127.0.0.1:8765) in Chrome or Edge.
4. Allow microphone access when prompted.
5. Press **Start microphone**, then enable **Monitor output** when you are ready to hear the processed signal.

To stop the server, close the terminal window or press Ctrl+C.

## Run on macOS or Linux

```bash
chmod +x run_linux.sh
./run_linux.sh
```

Then open [http://127.0.0.1:8765](http://127.0.0.1:8765).

## Model files

Place model files in the repository's `models/` directory. The app only lists recognised file extensions; it does not load or execute them.

## Audio routing

The browser monitor plays to the selected audio output. If a virtual audio cable is installed, select its playback endpoint in **Audio mixer → Monitor output device**, then select the corresponding recording endpoint in the target application. Keep monitoring muted until the correct route is selected to avoid feedback.

## Local service

The app binds to `127.0.0.1` only. It is not exposed to your network.

- `GET /api/health` — process health
- `GET /api/status` — local status and RVC bridge state
- `GET /api/voices` — style catalogue
- `GET /api/models` — local model inventory
- `GET /api/settings` — local settings
- `POST /api/settings` — save known settings
- `POST /api/bridge/check` — check a localhost backend's `/health` endpoint

## Chrome extension (new)

A Manifest V3 side-panel build is available in `extension/`. It opens as a full-height studio workspace rather than a small toolbar popup.

### Install in Chrome or Edge

1. Download the repository ZIP from GitHub and extract it.
2. Open `chrome://extensions` (or `edge://extensions`).
3. Enable **Developer mode**.
4. Choose **Load unpacked** and select the repository's `extension` folder.
5. Click the VOXEL toolbar icon to open the side panel.
6. Allow microphone access when prompted. Use **Monitor** only when you are ready to hear the processed signal.

### Expanded style library

The extension includes 260 searchable style recipes across streamer, narrator, professional, natural, and creative categories. Search, filter, favourite, and apply styles from the side panel. Each recipe now carries its own tone EQ, saturation, adaptive noise gate, de-esser, compression and room-ambience settings. These remain 260 DSP style recipes, not 260 trained AI voice models.

### Current extension capability boundary

The extension currently provides local microphone capture, a real-time Web Audio chain with rumble filtering, adaptive gate and sibilance control, multi-stage dynamics, subtle convolution room ambience, a waveform scope, style selection, and favourites. It does **not** yet replace a website's microphone, expose a system-wide virtual microphone, or perform neural RVC inference. Those require a separately integrated conversion runtime and audio-routing layer. Do not describe a DSP recipe as a cloned or neural voice.

## Tests

Run the basic server and safety checks with:

\`\`\`bash
python -m unittest discover -s tests -v
\`\`\`

## Project status

This is the initial studio foundation. Neural RVC inference and direct system-wide virtual microphone output are not yet implemented. Those require an explicitly selected RVC runtime and an audio-routing backend; the UI does not claim those features are active.
