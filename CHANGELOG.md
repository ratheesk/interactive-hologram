# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses
[Semantic Versioning](https://semver.org/).

## [Unreleased]

## [2.1.0] - 2027-01-01

Big screen, a portable version without Node, and multi-person gestures.

### Added

- **Big screen support** (for example a TV on HDMI):
  - The ⚙ **Big screen** button shows the hologram fullscreen on the other
    display. It uses Chrome's Window Management API, which asks permission
    once.
  - ⚙ **Screen size (inches)** gives the tracker the screen's real pixel
    density for touch depth. 0 means a phone.
- **Portable version without Node**:
  - `npm run build:portable` makes a zip that runs on any Windows laptop
    with Chrome.
  - **Start Hologram.bat** serves the app through PowerShell's built-in
    HttpListener, then opens the tracker and hologram windows.
- **Same-browser link**: pages in one browser talk over `BroadcastChannel`
  as well as the WebSocket relay, and duplicate messages are dropped.
  The tracker and the hologram on a monitor therefore need no server.

### Changed

- **Gestures with several people**:
  - The first person to show ✌ keeps control, and other people's hands are
    ignored (marked IGNORED on the feed).
  - Only the controller's own left hand acts as the modifier.
  - Control is freed by the stop sign, or after 3 s out of view.
- **Tracker page redesigned** as the HOLO//TRACK console (dark theme):
  - A status bar with indicator lights and a clock.
  - Framed camera feeds with a LIVE marker.
  - Numbered control panels, a Touch/Gestures switch with a gesture cheat
    sheet, a terminal-style status line, and styled controls.
- **On-feed overlays** (status, joint angles, RIGHT/LEFT hand labels) are
  drawn as console chips, with a targeting reticle on the fingertip.
- **Phone settings panel** restyled to match.
- **README**: the ASCII sketch is replaced with a flowchart image
  (`docs/architecture.svg`).

## [2.0.0] - 2026-12-18

Gesture control and a set of classroom scenes.

### Added

- **Gesture control mode** (choose *Gestures* on the tracker page):
  - The right hand controls everything: ✌ V sign starts control, three
    fingers stop it, ☝ the index finger moves a pointer, 🤏 a pinch clicks
    when released, and ✊ a fist grabs and turns the model.
  - The left hand modifies the right hand's actions: left ✊ + pinch zooms
    in on the pointed spot, left ✌ + pinch zooms out, and both fists slide
    the model sideways.
  - ✌✌ held with both hands, or the new **Reset view** button, resets zoom,
    slide and turn.
  - Fingers are classified from the hand skeleton's joint angles, with
    hysteresis and One Euro smoothing.
  - Left and right hands are told apart and labelled on the tracker.
  - An open hand, the natural resting pose, never triggers anything.
  - Turning while zoomed pivots around the zoomed spot.
  - A gesture event log is available in the console (`window.gestureLog`).
- **Anatomy lesson**, now the default scene:
  - An x-ray human body built from BodyParts3D, with skin, skeleton and 13
    touchable organs.
  - Touch or pinch an organ to zoom in and read its name and facts.
  - The build script `scripts/build-anatomy.mjs` merges and simplifies the
    source meshes into `public/anatomy/anatomy.glb`.
- **Atoms & molecules**:
  - Seven molecules build themselves from flying atoms, with real shapes and
    standard colours.
  - Touch an atom to open its Bohr model: protons, neutrons and electron
    shells.
- **Solar system**:
  - The Sun and eight procedurally painted planets lit by the Sun, with
    Saturn's rings and Earth's Moon.
  - Touch a planet to fly into it.
- **Optical illusions**:
  - A Penrose impossible triangle, closed only from the front.
  - Sugihara-style ambiguous solids: circle/triangle and square/circle.
  - Each pyramid face shows its own caption.
- **Dinosaurs**:
  - Six animated, glowing models (Quaternius, CC0) run through a scrolling
    landscape.
  - They breathe fire every few seconds and when touched.
- **Ghost**: a friendly sheet ghost that shouts BOO!, vanishes and
  reappears elsewhere.
- **Butterfly garden**: six butterflies flutter around flowers and land on
  them.
- **Docs**:
  - README with setup, calibration, gestures, scenes and licences.
  - MIT `LICENSE`.
  - A photo of the hologram.
- **Developer tools**: `?preview` exposes `window.holoDebug` for automated
  screenshots.

### Changed

- Phone hit-testing supports several touch zones per scene, each with an id.
- Touch zones follow the gesture zoom, turn and slide.
- The text-label helper moved to `public/js/text-sprite.js`.

## [1.0.0-touch] - 2026-12-18

Tagged `v1-touch`: the touch-only version.

### Added

- **Hologram display**: a four-view Pepper's-ghost renderer for a phone
  under a pyramid, served over Wi-Fi from a laptop.
- **Laptop tracker page**: webcam finger tracking with MediaPipe, and up to
  three cameras.
- **Screen calibration**:
  - Flashing dots with adaptive colour choice.
  - Robust affine and homography fits.
  - Side, reflected and overhead camera modes.
- **Finger calibration** on an inner pyramid parallel to the real one.
- **3D fingertip tracking**: two-camera fusion with same-finger matching.
- **Tracker tools**: phone QR code, camera picker, debug recording, and an
  offline `?preview` mode.
- **Scenes**: jellyfish, octopus (inks and hides), Christmas tree (snow on
  touch), beating heart (NIH 3D), jet engine with an exploded view, and the
  animated DreamSpace Academy logo.

[Unreleased]: https://github.com/ratheesk/interactive-hologram/compare/v2.1.0...HEAD
[2.1.0]: https://github.com/ratheesk/interactive-hologram/compare/v2.0.0...v2.1.0
[2.0.0]: https://github.com/ratheesk/interactive-hologram/compare/v1-touch...v2.0.0
[1.0.0-touch]: https://github.com/ratheesk/interactive-hologram/releases/tag/v1-touch
