# Interactive Hologram

An interactive **Pepper's-ghost hologram** for classrooms and workshops. A phone
lying flat shows four views of a 3D scene under a clear plastic pyramid, which
makes the scene appear to float inside it. A laptop camera watches your hands so
you can **touch** the hologram with a fingertip, or control it from a distance
with **hand gestures**.

The default scene is an **anatomy lesson**: an x-ray human body built from real
anatomical data. Touch an organ (or point and pinch at it) to zoom in and read
about it.

![The anatomy hologram: a glowing human body standing inside the pyramid on a phone, seen by the laptop camera](docs/hologram.jpg)

*The hologram seen from the tracker's camera: the pyramid stands on the phone,
which lies flat; the anatomy lesson's x-ray body floats inside it.*

![How it works: the viewer's hands are seen by the laptop camera; the tracker page runs the hand model, calibration and touch or gesture recognition, sends events through the WebSocket relay in node server.js to the phone, which renders four views under the pyramid, showing a floating 3D image](docs/architecture.svg)

## Features

- **HOLO//TRACK console**: the laptop tracker page is a dark control console
  with live status lights (server, phone, mode, cameras), framed camera feeds
  with on-feed status chips, and numbered panels for link, interaction,
  sensors, calibration and tools.

- **4-view hologram renderer** (three.js) for a pyramid placed tip-down on the
  phone, with adjustable view size, centre gap and mirroring.
- **Scenes** ("creatures"): anatomy (default), atoms & molecules, solar system, optical illusions, dinosaurs, ghost, butterflies, DreamSpace Academy logo,
  Christmas tree, human heart, jet engine, octopus, jellyfish; 1-4 copies.
- **Touch mode**: one or more cameras find your fingertip in 3D and detect when it
  touches the hologram. Includes automatic screen calibration and a finger
  calibration step.
- **Gesture mode**: control from a distance with the right hand; the left hand
  modifies the right hand's pinch (zoom) and fist (move).
- **Anatomy lesson**: skin, skeleton and 13 touchable organs from BodyParts3D;
  each organ zooms in with its name and facts.

## Atoms & molecules

Choose **Atoms & molecules** in the phone's ⚙ menu. Water, carbon dioxide,
methane, ammonia, oxygen, nitrogen and benzene are built in turn: the atoms fly
in and the bonds grow (single, double and triple bonds shown as 1-3 sticks),
in their real 3D shapes and the standard colours (H white, C grey, N blue,
O red). Touch or pinch an atom to open it as an atom model: a nucleus of
protons (red) and neutrons (grey) with electrons orbiting in shells, plus facts
such as how many bonds it makes. Touch again to go back.

## Solar system

Choose **Solar system** in the phone's ⚙ menu. The Sun and the 8 planets
(painted surfaces, Saturn's rings, Earth's Moon) orbit on a tilted plane that
slowly turns, so every pyramid face sees the orbits open up. The Sun lights
each planet, so each has a day and a night side. Touch or pinch a planet or
the Sun to fly into it: it fills the view with its name and facts; touch again
to go back. Pausing the rotation (relax the fist after a turn) also stops the
planets, which makes them easier to touch. Sizes and distances are squeezed to
fit and are not to scale; the hologram says so.

## Optical illusions

Choose **Optical illusions** in the phone's ⚙ menu. These use what only a
four-sided display can do: each pyramid face is a different fixed viewpoint, so
the class sees the illusion and the trick at the same time, and **each face
shows its own caption**.

- **Impossible (Penrose) triangle**: three straight bars whose loose ends line
  up along the front camera's line of sight (computed for its perspective), so
  the front sees a closed impossible triangle and the sides see the gap.
- **Ambiguous solids** (after Kokichi Sugihara's ambiguous objects): one object
  that is a circle from the front and a triangle from the side, then a square
  from the front and a circle from the side. Shown first as flat outlines.

Each illusion is held at its magic angle, then shaded and turned once to
reveal the trick. Touch or pinch to skip ahead.

## Dinosaurs and ghost

- **Dinosaurs** (glowing, with a neon outline in their own colours): animated low-poly T. rex, Triceratops, Stegosaurus,
  Velociraptor, Apatosaurus and Parasaurolophus (Quaternius, CC0) charge
  through a landscape: the ground, trees, rocks and ferns rush past and dust
  kicks up. Every few seconds, and when touched or pinched, the dinosaur rears
  up and breathes fire from its mouth (just for fun: real dinosaurs could not).
  No text, so the dinosaur fills the view; every ~20 s the next species takes
  over.
- **Butterflies**: six glowing butterflies flutter round a little flower
  garden; now and then one lands on a flower and slowly opens and closes its
  wings. Touch or pinch one and it startles away.
- **Ghost**: a friendly glowing sheet ghost (fitting for a Pepper's *ghost*
  display) with a rippling hem, blinking eyes and waving arms. Touch it: it
  shouts "BOO!", vanishes like the original stage illusion and reappears
  somewhere else.

## Requirements

- **Node.js 18+**
- A laptop with a webcam (external USB cameras are supported, up to 3)
- A phone on the **same Wi-Fi** as the laptop
- A Pepper's-ghost pyramid (clear plastic, placed tip-down on the phone screen)
- Chrome or Edge on the laptop for the tracker page

## Setup

```bash
npm install
```

`npm install` also runs `scripts/download-model.js`, which downloads two files
into `public/models/` (not committed to git):

| File | Source | Used for |
|---|---|---|
| `hand_landmarker.task` | Google MediaPipe | hand tracking |
| `heart.glb` | NIH 3D Print Exchange (public domain) | the "Human heart" scene |

## Running

```bash
npm start            # or: PORT=9000 npm start
```

The server prints the addresses and a QR code:

| Page | Open on | Purpose |
|---|---|---|
| `http://<laptop-ip>:8080/` | **phone** | the hologram (scan the QR code) |
| `http://localhost:8080/tracker` | **laptop** | camera tracking, calibration, gestures |
| `http://localhost:8080/control` | laptop | simulate touches without a camera |

The tracker page also has a **Phone QR code** button.

On the phone, tap **⚙** to change the scene, the number of copies, the view
size, the centre gap and mirroring.

## Big screen (HDMI)

The hologram page works on any screen. With a TV or monitor connected to the
laptop (Windows: **Win + P → Extend**):

1. Open `http://localhost:8080/` on the laptop and tap **⚙ → Big screen**.
   Chrome asks once for permission to use your screens, and the hologram goes
   fullscreen on the big screen. Alternatively, drag the window there and
   press **Fullscreen**.
2. Close the hologram page on the phone, so only one display is connected.
3. In **⚙**, set **Screen size (in)** to the screen's diagonal, then adjust
   **View size** and **Centre gap** so the four views sit under the faces of
   the pyramid.
4. Use **Gestures** right away. For **Touch**, aim the camera at the big
   screen and run both calibrations again.

### Portable version (no Node)

For a Windows laptop without Node, where one Chrome shows both the tracker
and the hologram (on a monitor):

1. On a machine with the project installed, run `npm run build:portable`.
   It makes `dist/hologram-portable/` and `dist/hologram-portable.zip`
   (about 25 MB).
2. Copy the zip to the other laptop, unzip it, and double-click
   **Start Hologram.bat**.
   - A small PowerShell script serves the files on `http://localhost:8080`,
     using Windows' built-in HttpListener.
   - Chrome opens the tracker, and the hologram in a second window.
3. Move the hologram to the monitor with **⚙ → Big screen**, pick the camera
   in the tracker, and use **Gestures**.

The two pages talk inside the browser (`BroadcastChannel`), so there is no
relay server and no phone support. `README.txt` in the folder has the
steps for the people running it.

## Touch mode

1. Open the hologram on the phone and put the pyramid on it.
2. Place each camera so it sees the hologram at about its height. With two
   cameras, put them about 90° apart around the pyramid for true 3D touch.
   One camera is enough when the viewer stands **opposite** the laptop.
3. Keep hands away and press **Calibrate hologram** (30-60 s). The phone flashes
   dots; the tracker picks the dot colour that stands out best against the
   background and fits each camera to the screen.
4. Choose where the viewer stands, then press **Calibrate finger**. A glowing
   pyramid appears inside the real one: touch each flashing point (left, right,
   top). This corrects for where your fingertip actually is.
5. Touch the hologram.

Calibration is saved per camera in the browser (`localStorage`). Recalibrate
after moving the phone or a camera.

## Gesture mode

Select **Gestures** under *Interaction* on the tracker page. The right hand does
all the controlling. The left hand only changes what the right hand's pinch or
fist does. An open hand is the resting pose and never triggers anything.

| Hand(s) | Gesture | Action |
|---|---|---|
| Right | ✌ V sign, held ~0.5 s | Start control (and resume auto-rotation) |
| Right | 3 fingers up (index, middle, ring), held | Stop control |
| Right | ☝ point | Move the pointer over the hologram |
| Right | 🤏 pinch and release | Click under the pointer (e.g. choose an organ) |
| Right | ✊ fist, move left/right | Turn the model; relax the fist to let go (stays paused) |
| Right | ✌ while paused | Resume auto-rotation |
| Left ✊ held + right | 🤏 pinch and release | Zoom in ×1.5 on the pointed spot (up to 4×) |
| Left ✌ held + right | 🤏 pinch and release | Zoom out (fully out re-centres) |
| Left ✊ + right ✊ | move the right fist left/right | Slide the model sideways |
| Both | ✌ with both hands, held ~1 s | Reset the view: zoom, slide and turn back to the start; an open organ returns to the body |

When zoomed in, turning pivots around the zoomed spot so it stays in view.
The tracker page also has a **Reset view** button that does the same.

**Several people in view:** the first person to hold ✌ takes control.

- Their right hand is followed frame to frame, by position and size.
- Their left hand is the one beside it at a similar size, so it is at the
  same distance from the camera.
- Everyone else's hands are marked **IGNORED** on the tracker and do
  nothing.
- Control is free again when that person stops (three fingers) or stays out
  of view for 3 seconds. A brief dip out of view keeps control.

How gestures are recognised:

- MediaPipe HandLandmarker gives 21 3D joints per hand and whether it is a
  left or right hand (smoothed over frames, shown as RIGHT/LEFT on the tracker).
- Each finger is classified as extended or folded from the bend angles at its
  three joints, with hysteresis; a pose must hold for a few frames.
- Hand motion is smoothed with a One Euro filter.
- With nobody in control, a right hand showing ✌ is picked first; otherwise
  the biggest (closest) one.

## Anatomy model

`public/anatomy/anatomy.glb` (2.6 MB, ~145k triangles) is built from
BodyParts3D by `scripts/build-anatomy.mjs`:

- Each organ's parts are merged into one mesh, converted to metres with y up,
  welded and simplified with meshoptimizer to a per-organ triangle budget.
- BodyParts3D models the lungs only as airway and vessel trees, so each lung
  also gets an approximate outer shell (convex hull of its branches).
- The skin's external genital region is smoothed over (mannequin-like) for
  school audiences.

Organs: brain, heart, lungs, trachea, oesophagus, liver, gallbladder, stomach,
pancreas, small intestine, large intestine, kidneys, bladder, plus skin and
skeleton (torso and skull only in this data set).

To rebuild it, download `partof_BP3D_4.0_obj_99.zip` and
`partof_element_parts.txt` from the
[BodyParts3D archive](https://dbarchive.biosciencedbc.jp/en/bodyparts3d/),
unzip, then:

```bash
node scripts/build-anatomy.mjs <folder with partof_element_parts.txt> <folder with the .obj files>
```

## Project structure

```
server.js                 HTTP server, WebSocket relay, QR code, debug saving
public/
  index.html              phone: hologram page (⚙ settings)
  tracker.html            laptop: cameras, calibration, gestures
  control.html            laptop: simulate touches
  js/
    main.js               phone: scene, touch hit-testing, gesture pointer, zoom/pan
    hologram.js           4-view Pepper's-ghost renderer
    tracker.js            cameras, hand detection, calibration, fusion, gesture plumbing
    gestures.js           gesture recognition (skeleton-based)
    calib-math.js         homography, affine fits, camera pose, phone <-> world mapping
    net.js                WebSocket client with reconnect
    particles.js          sparkles, ink, snow
    anatomy.js            anatomy lesson
    molecules.js          atoms & molecules lesson
    solar.js              solar system lesson
    illusions.js          optical illusions (per-face captions)
    dinosaurs.js          running, fire-breathing dinosaurs
    ghost.js              ghost
    butterflies.js        butterfly garden (uses butterfly.js)
    text-sprite.js        text labels for scenes
    heart.js engine.js logo.js tree.js octopus.js jellyfish.js butterfly.js
  anatomy/                anatomy.glb + ATTRIBUTION.md
  dinosaurs/              animated dinosaur models (FBX) + License.txt
  logo/dsa.svg            DreamSpace Academy logo
  models/                 downloaded models (git-ignored)
docs/hologram.jpg         README photo
docs/architecture.svg     README flowchart
scripts/
  download-model.js       downloads the hand model and heart model
  build-anatomy.mjs       builds anatomy.glb from BodyParts3D
```

Every scene implements the same small interface: `object`, `hue`, `home`,
`update(dt)`, `startle(point)`, `hitZone()` → `{a, b, r}` (a capsule),
`hitCenter()`, `autoSpin`, and optionally `faceCamera(cam)` or `hitZones()`
(several touch targets with ids, as in the anatomy scene).

## Development

- **Offline preview**: open `/?preview` to render the hologram without
  connecting to the server (it won't act as a phone). `/?preview&calib` shows
  the finger-calibration target.
- **Debug snapshots**: on the tracker page, *Record debug snapshots* saves
  camera frames and tracking/gesture state to `./debug/` (git-ignored).
- **Scene access in previews**: with `?preview`, `window.holoDebug.creatures`
  exposes the scene objects (e.g. `creatures[0].startle(null, 'saturn')`).
- **Gesture log**: in the tracker's browser console, `window.gestureLog` lists
  recent gesture events and `window.gestureState` shows the live state.
- The touch-only version is tagged `v1-touch`.

## Changelog

See [CHANGELOG.md](CHANGELOG.md).

## Licences

- **Source code**: [MIT](LICENSE).
- **Anatomy model**: derived from BodyParts3D, © The Database Center for Life
  Science, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). See
  [public/anatomy/ATTRIBUTION.md](public/anatomy/ATTRIBUTION.md).
- **Dinosaur models** (`public/dinosaurs/`): "Animated LowPoly Dinosaurs" by
  Quaternius, CC0 1.0 (public domain); see `public/dinosaurs/License.txt`.
- **Heart model** (downloaded): NIH 3D Print Exchange, public domain.
- **Hand model** (downloaded): Google MediaPipe, Apache 2.0.
- **DreamSpace Academy logo** (`public/logo/dsa.svg`): a trademark of its owner,
  not covered by the MIT licence.
- **Libraries**: three.js (MIT), MediaPipe Tasks Vision (Apache 2.0), ws (MIT),
  qrcode (MIT), glTF-Transform (MIT), meshoptimizer (MIT).
