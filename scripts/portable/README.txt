HOLO//TRACK - portable version (no Node needed)
================================================

Runs on any Windows 10/11 laptop with Google Chrome. Nothing to install.
The tracker and the hologram run in the same Chrome and talk to each other
directly. The hologram is shown on a monitor under the pyramid.

1. Plug in the monitor (extend the display, don't duplicate it:
   Windows key + P -> Extend) and the external camera.
2. Double-click "Start Hologram.bat".
   A black window opens - keep it open, it is the local server.
   Chrome opens the tracker, and the hologram in a second window.
   If Chrome doesn't open, go to http://localhost:8080/tracker yourself.
3. Tracker window: allow the camera. In "03 Sensors" pick the external
   camera. In "02 Interaction" choose Gestures.
4. Hologram window: click the gear icon -> Big screen, and allow Chrome
   to use your screens. The hologram fills the monitor.
   Set "Screen size (in)" to the monitor's diagonal, then adjust
   "View size" and "Centre gap" so the four views sit under the pyramid.
5. Keep the tracker window visible on the laptop (not minimised), or
   Chrome slows the camera down.

Gestures (right hand controls, left hand modifies; open hand = rest):
   V sign           start control        three fingers   stop
   index finger     move the pointer     pinch + release click
   fist             grab and turn        left fist + pinch   zoom in
   left V + pinch   zoom out             both fists + move   slide
   both V (1 s)     reset the view

Several people: whoever shows V first has control; other hands are ignored
(marked IGNORED) until that person shows three fingers or steps out of view
for 3 seconds.

Stop: close the black window.

Troubleshooting
- "No free port": another program uses 8080-8099; close it and retry.
- Windows SmartScreen or a security prompt on the .bat: choose
  "More info" -> "Run anyway" (it only starts PowerShell with serve.ps1).
- Settings and calibration are saved in this Chrome for
  http://localhost:8080, so use the same port each time.
