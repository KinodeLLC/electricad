# Changelog

All notable changes to ElectriCAD. Downloads for each version are on the
[Releases page](https://github.com/KinodeLLC/electricad/releases). The full
design notes for each version are in [docs/ROADMAP.md](docs/ROADMAP.md).

## 0.9.18 — Assembly variants and design checks

- Added named assembly variants with per-part population and sourcing choices,
  separate BOM and placement exports, assembly manifests, and test checklists.
- Added per-net trace width, clearance, routed length, and via rules. DRC and
  one-click routing use the net rules.
- Added project part approval records tied to footprint and pin mapping, plus
  missing-pad checks and a part manifest in fabrication output.
- Added a wiring check for invalid pins and wires, duplicate references, and
  disconnected part ports, with click-to-find results.
- Added PCB reports for copper islands, unassigned shapes, dangling traces,
  and dangling vias, with click-to-find results.
- Checked part pin mappings during approval and validated all variants before
  fabrication files are written. Direct export now reviews DRC errors.

## 0.9.17 — PCB shape, 3D, routing, and enclosure tools

- Added editable PCB outlines, dimensioned part and assembly previews, and a
  net browser in the PCB workspace.
- Added one-click trace routing with design-rule checks and an undo step.
- Added DXF board outline export and printable base/lid STL enclosure export.
- Added OctoPrint connection and sliced G-code upload with a separate choice
  to start the print.

## 0.9.16 — Editor, device, Git, and inspection tools

- Added text cleanup, line transforms, file location tools, tab actions, and
  Monaco editing commands to the command palette and menus.
- Added device nicknames, favorites, visibility, per-device serial preferences,
  connection history, USB details, manual rescan, live serial statistics, and
  text/CSV/JSONL session capture.
- Added Git tags, stashes, tracked-file and commit search, file history,
  diff statistics, branch comparison, worktrees, and remote management.
- Added read-only firmware image inspection, Intel HEX validation, image
  comparison, and a project health report.
- Renamed runtime PiNode identifiers to ElectriCAD. Legacy file and macro names
  remain only where needed to open and upgrade older projects and sketches.

## 0.9.15 — Git sources and screenshots

- Choose a local Git repository for the Git panel and set its origin to
  GitHub, GitLab, Bitbucket, or a custom URL.
- Save a full-window screenshot from the app for demos and support.

## 0.9.14 — Board readback and serial handoff

- Read an AVR board's compiled flash or EEPROM into the active editor tab as
  assembly or Intel HEX. Save it when needed; the original sketch source cannot
  be recovered from program memory.
- Read program and Flash firmware controls are buttons. Serial handoff now waits
  for Windows to release the port before a board operation starts.
- Device discovery, connection notices, firmware flashing, live debugging and
  interactive AI debugging are available for supported hardware and tools.

## 0.9.11 - Windows installer repair

- Updated the Windows installer to avoid a startup crash on some PCs.
- Release checks now cover default-path installs and upgrades from 0.9.9.

## 0.9.10 — Preserve edits made during save

- An edit made during a save remains unsaved until that edit is written.
- Overlapping editor saves run in order. Closing a tab does not discard newer edits.

## 0.9.9 — Solder joints and honest hover in 3D

- Fixed: in the 3D view, hovering the bottom of the board showed parts that
  sit on the top. Hover now answers only for the nearest visible surface.
- New: every pad and solder joint from the makers' design files
  (tools/extract-board-joints.js → renderer/boardjoints.js): part, pad, net
  and whether it is through-hole or surface-mount. Hover one in 3D to see the
  header pin it belongs to and everything else on its net; the whole net
  lights up. Header plastic and pins answer for the pin under the pointer.
  Test pads and empty footprints say so. The Nano Every publishes no copper,
  so it has no joints; clone boards have none either (no design files).

## 0.9.8 — 3D movement controls

- Smooth, eased camera in the 3D view with flick inertia. Respects the
  system's reduced-motion setting.
- Mouse: drag to spin and tilt, right-drag or Shift-drag to move, wheel to
  zoom at the pointer, double-click to fit. Touchpad: pinch to zoom, swipe
  sideways to spin. Touch: one finger spins, two fingers pinch and move.
- Keyboard (click the view first): arrows or WASD spin and tilt, Shift +
  arrows move, + / − zoom, 1–6 and 0 jump to Front, Back, Left, Right, Top,
  Bottom, Iso, H Home, F Fit, Space auto-spin, ? lists every control.
- Large labelled buttons: Home, Iso, Top, Bottom, Front, Back, Left, Right
  views; spin, tilt and zoom (hold to keep going), Fit, Auto-spin and Keys.
- Fit frames the whole board exactly from any direction.

## 0.9.7 — Real-looking boards, clones and 3D

- 3D view: spin any board that has design-file geometry (UNO family, Mega,
  Leonardo, Nano, Nano Every, the Feathers). Parts sit where the design files
  put them at their package's standard height; silkscreen, markings and live
  pins are painted on; hover a part for its box. Boards without that geometry
  keep the flat front and back. Uses three.js 0.159 (MIT), loaded on demand.
- "Report wrong image" is now a clear bordered button with a flag icon under
  the board picture.
- Board drawings now carry the real silkscreen from the makers' design files:
  pin labels, PWM / COMMUNICATION / POWER / ANALOG IN / DIGITAL headings,
  "MADE IN ITALY", part outlines, and the bitmap logos on the Adafruit
  Feathers (tools/extract-board-silk.js → renderer/boardsilk.js and
  renderer/img/silk). Only what the files contain is drawn.
- Boards are drawn in their real solder-mask colour (Arduino teal, sampled
  from Arduino's renders; black for the Adafruit Feathers) with a soft sheen.
- Fitted headers are drawn as black plastic with depth: female sockets on the
  shield headers, male 2×3 headers on ICSP (including the USB chip's ICSP on
  the Uno, Mega and Leonardo).
- Real photos, perspective-corrected so every pad sits on its pin, all
  openly licensed (credits in renderer/img/boards/CREDITS.md): a genuine
  UNO R3, and photos are cropped to the board instead of showing the table.
- Clone boards as revisions you can pick (the genuine board stays the
  default for detection): the blue SMD UNO with CH340G (photo), the black
  Mega 2560 + WiFi HW-888 with CH340G and ESP8266 (front and back photos),
  and the blue CH340G and USB-C Mega clones. Where no photo or design file
  exists, only what every clone shares is drawn (outline, holes, headers)
  and the parts are left out rather than guessed.

## 0.9.6 — Every component, hover box and full card

- Every fitted part (541 across 12 boards and revisions) placed from the
  makers' design files, with part numbers, values, packages and roles.
- Factory markings shown only where the print is known; nothing is invented.
- Hover any part on the board, the wiring canvas or the PCB for a short box
  with Details and LCSC / Digi-Key / Mouser links (they only open pages).
- Details card with connections, a close-up from the board picture, live
  specs, price breaks, stock, datasheet, footprint and pinout.

## 0.9.5 — Onboard LEDs

- Every board's LEDs placed from the makers' files and driven the way the
  real board drives them: pin LEDs, ON, TX/RX, Feather charge, NeoPixels and
  the UNO R4 WiFi LED matrix.
- Telemetry library 0.7.0 with UNO R4 support.

## 0.9.4 — Real boards

- Uno R3, Mega 2560 Rev3, Nano 3.x, Leonardo and Nano Every drawn in mm from
  Arduino's CAD, with official pictures and photos rectified onto the pins.
- Drawn / image / both / overlay views, front and back, rotate, and a
  revision picker with board detection.

## 0.9.3 — Real parts, grid, bug reports

- Live JLCPCB / LCSC parts search with KiCad symbols and footprints built in.
- Real catalogue parts on the canvas, PCB, BOM and CPL.
- Grid on the canvas and PCB, and in-app bug and wrong-image reports.

## 0.9.2 — PCB layers, pours, full screen

- 1, 2, 4 and 6 layer boards, inner planes, copper pours, per-layer Gerbers.
- Layers panel, pour tool, full screen by default.

## 0.9.1 — PCB editing controls

- Undo, redo, delete, nudge, and a properties panel for holes, vias, traces,
  text and parts.

## 0.9 and earlier

- PCB layout, ordering exports and the Windows .exe (0.9), and the earlier
  phases listed in [docs/ROADMAP.md](docs/ROADMAP.md).
