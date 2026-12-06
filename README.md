# Zephyr-Startr

> A fast web-based project generator for [Zephyr RTOS](https://www.zephyrproject.org/).

Zephyr-Startr generates minimal, ready-to-compile **West workspace** archives directly in your browser. It configures West manifests, CMake build scripts, Kconfig options, and starter application source code in **C**, **C++**, **Rust** or **Swift** tailored to your exact hardware board and selected subsystems.

No backend server is required — everything runs entirely client-side and can be hosted statically on **GitHub Pages**.

---

## Key Features

* **All-Inclusive West Manifests with Shallow Clones (`west update -n`)**:
  Lists all 80+ upstream Zephyr modules in `app/west.yml`'s `name-allowlist`. Required modules for your target board's CPU architecture (e.g. `cmsis`, `cmsis_6`, `hal_nordic`, `hal_stm32`, `hal_espressif`) and enabled subsystems (e.g. `littlefs`, `lvgl`, `mbedtls`) are actively uncommented, while all other upstream modules are cleanly commented out (`# - <module>`). Running `west update -n` performs shallow git copies (depth 1) of the allowlisted repositories, saving multiple gigabytes of disk space and download time.
* **Multi-Language Support (C, C++, Rust, Swift)**:
  * **C (Standard)**: Native embedded C99/C11/C23 application code (`main.c`) utilizing Zephyr kernel APIs.
  * **C++ (Modern)**: Embedded C++17/C++20 (`main.cpp`) with `CONFIG_CPP=y`, classes, and standard C++ libraries (`libstdc++` / `libc++`).
  * **Rust (Embedded, experimental)**: `no_std` application (`src/lib.rs`, `Cargo.toml`) using the [zephyr-lang-rust](https://github.com/zephyrproject-rtos/zephyr-lang-rust) module. Requires Zephyr 4.0+.
  * **Swift (Embedded Swift, very experimental)**: `src/main.swift` plus a `src/Bridging.h` for C macros, using the [zephyr-lang-swift](https://github.com/cm0x4D/zephyr-lang-swift) module. Requires Zephyr 4.5+, a Swift 6 toolchain with Embedded Swift, CMake 3.29+ and Ninja. Only offered for supported CPUs: Cortex-M0/M3/M4/M7/M33/M55/M85, RISC-V (not RV32E) and x86.
* **Per-Release Board Lists**:
  Every supported Zephyr release and `main` gets its own board list, generated from the Zephyr tree (`board.yml` + Twister board files). Targets are exact `west build -b` identifiers, and the HAL module is chosen from the board's SoC.
* **Module Options Tree**:
  Every selected module expands into its Kconfig options, grouped by menu and generated per release from the Zephyr docs' Kconfig database: checkboxes, numbers with ranges, choices and help texts. Options whose prerequisites are off are hidden; drivers that devicetree enables show whether the selected board has the hardware (Zephyr 4.3+, from the docs board catalog), and drivers for hardware the board lacks are hidden. Only changed values are written to `prj.conf`, and the module catalog is checked against every release at build time.
* **Advanced Kconfig Editor**:
  Extra `prj.conf` lines get autocomplete over all Kconfig symbols of the selected release (by name or description) and are checked as you type: unknown symbols, symbols without a prompt, wrong value types and out-of-range numbers are flagged.
* **Devicetree Overlay Editor**:
  A CodeMirror editor for `boards/<board>.overlay` with syntax highlighting, autocompletion (the selected board target's node labels, compatibles filtered by bus, properties and enum values from the bindings, `chosen` entries) and linting (syntax, unknown labels, disabled nodes, unknown compatibles and properties, missing required properties, wrong value types). Board labels come from each target's DTS and bindings from `dts/bindings`, both generated per release.
* **Supported Releases First**:
  Follows the [Zephyr release policy](https://docs.zephyrproject.org/latest/releases/index.html): the two most recent release series plus LTS series within their 5-year support window (currently `v4.5.0`, `v4.4.2`, `v3.7.2` LTS), each at its latest patch release. Older releases back to 3.7 remain selectable but are greyed out and marked EOL or superseded. The list is regenerated at every deploy; releases published since then are picked up live from the GitHub API.
* **Fast, Intuitive UX**:
  * **Interactive Explorer (`Ctrl + Space`)**: View file tree and syntax-highlighted code preview before downloading.
  * **One-Click Generate (`Ctrl + ⏎`)**: Creates and downloads `{projectName}.zip` on the fly using JSZip.
  * **Shareable Links**: Encodes project configurations into the URL for instant sharing and bookmarking.
  * **Application Presets**: Quick templates for Blinky / Status LED, Minimal Hello World, Bluetooth LE, Shell CLI, Sensor Reader, and IoT Network Client.
* **Comprehensive Documentation (`README.md`)**:
  Every generated ZIP includes a detailed, standalone `README.md` with step-by-step instructions for Python virtual environments (`.venv` at workspace root), host preparation for **macOS** (Homebrew) and Linux/Windows, shallow West workspace initialization (`west init -l app && west update -n`), building (`west build -b <board>`), flashing (`west flash`), and serial terminal monitoring.

---

## Project Structure

```
zephyr-startr/
├── public/
│   └── data/
│       ├── boards/           # generated: one board list per release (<tag>.json)
│       ├── kconfig/          # generated: per release, module index, one options subtree per module, all symbols
│       ├── hardware/         # generated: per release, devicetree compatibles per board (4.3+)
│       ├── devicetree/       # generated: per release, labelled nodes per board target + bindings
│       ├── modules.json      # embedded subsystems and drivers catalog
│       └── releases.json     # generated: supported releases & LTS markers
├── scripts/
│   └── generate-data.mjs     # builds releases.json + boards/ from the Zephyr git tree
├── src/
│   ├── components/
│   │   ├── ActionBar.tsx     # Sticky footer with Generate, Explore, Share, Reset
│   │   ├── ApiTokenModal.tsx # Optional GitHub PAT for 5,000 req/hr rate limits
│   │   ├── BoardModal.tsx    # Searchable modal across 1,750+ boards
│   │   ├── Dependencies.tsx  # Categorized module & subsystem browser
│   │   ├── FileExplorerModal.tsx # File tree & syntax viewer (Ctrl + Space)
│   │   ├── Header.tsx        # Top navbar with live status and doc links
│   │   ├── KconfigEditor.tsx # Extra prj.conf lines with autocomplete and checks
│   │   ├── ProjectSettings.tsx # Name, Zephyr release, board picker, presets
│   │   └── Toast.tsx         # Notification toast system
│   ├── services/
│   │   ├── generator.ts      # West manifest, CMakeLists, prj.conf, main.c, zip builder
│   │   └── zephyrApi.ts      # Live GitHub API queries with caching and fallback
│   ├── types/
│   │   └── index.ts          # TypeScript interfaces (Board, Module, Release, etc.)
│   ├── utils/
│   │   └── urlState.ts       # URL search params serialization & sharing
│   ├── App.tsx
│   ├── App.css
│   └── main.tsx
├── index.html
├── package.json
└── vite.config.ts
```

---

## Getting Started (Local Development)

```bash
# 1. Install dependencies
npm install

# (dev and build run `npm run data` first: it generates the release and board data
#  from the Zephyr repository. First run ~1 min; afterwards only `main` is refreshed daily.
#  Set GITHUB_TOKEN to avoid GitHub API rate limits.)

# 2. Start Vite development server
npm run dev

# 3. Build for production (outputs to dist/)
npm run build

# 4. Preview production build
npm run preview
```

---

## Deploying to GitHub Pages

Because Zephyr-Startr runs 100% client-side without any server requirement, it can be deployed directly to GitHub Pages:

1. **Configure Repository Settings on GitHub**:
   - Navigate to your repository on GitHub.
   - Go to **Settings** → **Pages**.
   - Under **Build and deployment** → **Source**, select **GitHub Actions**.

2. **Automated CI/CD Workflow**:
   - The included workflow [`.github/workflows/deploy.yml`](.github/workflows/deploy.yml) automatically triggers on push to `main` or `master`.
   - It runs `npm ci`, verifies code quality with `npm run lint`, builds the production bundle with `npm run build`, and publishes `dist/` directly to GitHub Pages.

3. **Subpath & Custom Domain Compatibility**:
   - In `vite.config.ts`, `base: './'` is configured to resolve all assets relatively, ensuring out-of-the-box compatibility with repository subpaths (`https://<username>.github.io/<repo>/`) as well as custom apex/subdomains.

---

## License

Apache-2.0
