# Changelog

All notable changes to ElectriCAD. Downloads for each version are on the
[Releases page](https://github.com/KinodeLLC/electricad/releases). The full
design notes for each version are in [docs/ROADMAP.md](docs/ROADMAP.md).

## 0.12.0 — Updates from inside the app

- ElectriCAD looks for a new version when it starts and shows a green button in
  the menu bar when there is one. **Help → Check for Updates…** looks right away,
  and Settings → App turns the automatic check off.
- Read what changed, download it and restart into it from the app. The Setup and
  the portable version are both updated where they are. The portable one keeps
  its file name, with the version before it saved next to it.
- Downloads are compared with the release's published SHA-256 checksum before
  they can run. Unsaved work is always asked about first, and an update waits
  for a running build, upload or flash.
- 0.11.0 and older cannot update themselves: install this version by hand once.

## 0.11.0 — 3D Design: make the case, the bracket and the robot too

### A new workspace: 🧊 3D Design
- Describe a part in the chat on the right and it is modelled. Every change
  shows as a green preview first; Apply puts it in as one undo step, Reject
  leaves the design alone. A change that does not build goes back with the
  reason, so it can be put right.
- Click a face, an edge or a part with **Change** and say what you want there,
  or draw on the picture and send that. The copilot knows your board, circuit,
  PCB and the measured size of every part. It works with every AI provider
  already in Settings; checking a picture needs a model that can see images.
- Or build by hand: boxes, cylinders, spheres, cones, tubes, drawn outlines,
  turned, swept and blended shapes, text, gears, belt pulleys, vents, and
  M2 to M5 holes (clear, tapped, countersunk, heat-set insert). Round and angle
  edges, hollow, mirror, repeat, join, cut. Every step can be edited, dragged
  to a new place, switched off or deleted, and sizes can have names and sliders.
- Measure distances, angles, radii and wall thickness. Move and turn with
  handles, cut a section, pull the parts apart, pin comments to the model.
- STEP and STL files open from a button or by dropping them on the view.

### Cases from your board
- One click makes a case for the Uno R3, R4 Minima and R4 WiFi, Mega, Leonardo,
  Nano, Nano Every, the Feathers, the Raspberry Pi Pico, the Pi 4 and
  Espressif's ESP32-DevKitC V4, with posts
  under the maker's own hole positions and openings for the sockets. Any other
  board works from its size. Snap-fit, screw-down, sliding or push-fit lid.
- **3D enclosure…** in the PCB tab makes the case for your own board, and offers
  to update it when the PCB changes.
- Ready-made brackets, battery holders, servo, motor and sensor mounts, a robot
  chassis, a robot arm, gears, a belt drive, and finger-joint and fold-flat
  boxes. Keep your own parts in a library.

### Checks, strength and motion
- Checks: parts that overlap, whether the board goes in and cables reach their
  sockets, thin walls, overhangs, and whether it fits your printer.
- Strength: pick where a part is held and loaded and see where it is weakest,
  how far it bends and how close it is to breaking, with fixes to try. Also
  drops, screw tightening, snap-fit clips, and heat from the circuit simulator.
  These are estimates. They are tested against textbook answers, and they are
  no substitute for testing a part that could hurt someone.
- Motion: hinges, wheels, sliders and driven gears with gravity and contact.
  The open sketch moves the model's servos and motors, and each motor is
  checked against the load it has to hold.

### Files and building
- STL, 3MF, STEP, DXF, dimensioned PDF drawings, pictures, parts and cut lists,
  and a build plan with pictures. Lay flat turns every part onto its best side
  and packs them on your bed.
- The design is saved in the project with a backup of the last good save, plus
  named versions you can compare side by side.

### Fixed
- First-time setup of the Arduino tools no longer fails on PCs where another
  program's `tar` comes before the one in Windows.

## 0.10.0 — Live current, real damage, full copilot

### Simulator: watch the current, see what burns
- Current now moves. Dots run along every wire and through every part in the
  direction the solver found, faster and denser as the current rises. Each
  wire's current is solved on its own, so parallel wires split it and dead
  branches stay still and dim.
- Wires warm from blue through orange to red as they near a jumper wire's
  ~1 A limit, and pulse past it. The busiest wire of each net shows its
  current. Hover any wire for its current, the voltage at each end, and its
  share of the board's supply.
- Click a wire while running to trace its loop: everything its current flows
  through, from the source and back.
- New simulator bar: animation speed, pause (direction arrows instead of
  dots), conventional or electron flow, a voltage map that tints every pin by
  its voltage, damage on/off, sound, the damage log and Repair all. Reduced
  motion settings are respected.
- Overload damage. Every part gets a stress ratio against its rating: power
  for resistors and regulators, current for LEDs, diodes, transistors,
  batteries and motors, voltage for capacitors, coils and modules (catalogue
  parts use their own absolute maximums). Heat builds like real I²t heating:
  nothing inside the rating, slowly at 120%, almost instantly at 5×.
- Parts show it. Hot parts glow, stressed ones shimmer, electrolytics bulge
  and then vent, ceramics crack, cells swell, overloaded parts smoke, and
  severe overloads catch fire. A failure throws sparks.
- Failures change the circuit the way the real part does: open (resistors,
  LEDs, fuses, electrolytics) or short (diodes, transistors, ceramics). The
  solver re-runs with the failure in place, so failures cascade.
- Pins pushed past 40 mA burn out and stop driving. More than the board's
  supply voltage on any pin fries the chip. An ammeter across a supply blows
  its fuse.
- The damage log records what failed, when, and the numbers ("LED1: 86.5 mA
  in a part rated 30 mA (2.9×)"). Click an entry to find the part. Repair one
  part from its right-click menu, or all of them at once. Damage is saved
  with the project.
- Per-pin load bars on the board, rail and supply totals, and a "% of rating"
  tag on parts running close to their limit.
- Fixed: a pin above the supply voltage was only flagged on 3.3 V boards.
  5 V boards now warn too.
- Fixed: the warning strip could say "no issues" while a part was burned
  out. Failed parts and dead pins now lead the list.

### AI copilot
- The copilot sees the wiring canvas: parts, values, ports, wires, live
  currents, simulator warnings and everything that has failed. It also sees
  PCB design-rule results and a cross-check of the pins your code uses
  against the pins you wired.
- Proposed circuit changes arrive as a preview card (add parts, change
  values, rewire, remove). Nothing changes until you press Apply, and one
  Ctrl+Z on the canvas undoes all of it. Unknown parts, ports or pins are
  refused with a reason.
- Whole-file code changes show a diff first; Apply writes them into the
  editor as one undo step.
- One-click actions: Fix my circuit, Explain damage, Fix build errors,
  Explain code, Sketch from wiring, Check pins, Explain PCB checks.
- Each project keeps its own chat history. Save exports the chat to Markdown.
  Retry after a failed answer. Ctrl+Shift+A jumps to the copilot.
- Settings: Load model list asks your provider which models your key can
  use; Test connection checks the key, model and network in one click.
- The workspace context is capped so large projects still fit every
  provider. The copilot never orders boards, uploads or flashes on its own.
- Larger, labeled copilot buttons with tooltips, and a Send button.

### Other fixes
- Switching projects now reloads the wiring canvas even while it is hidden,
  so it never shows (or tells the copilot about) the previous project.
- Stopping the simulator clears its effects and the traced loop.

## 0.9.21 and 0.9.22 — PCB constraint diagrams and checks

- Electrical rules gained maximum stub length; physical rules gained an
  allowed neck width and length.
- Differential-pair rules for matching net names such as `DATA_P` and
  `DATA_N`: primary and neck gaps, maximum uncoupled length and maximum
  routed length. The check is a layout check on parallel trace geometry, not
  signal-integrity simulation.
- **DRC Modes** turns each rule category on or off and sets which copper
  layers it covers.
- Clearer constraint diagrams in the Constraints panel.

## 0.9.19 and 0.9.20 — Keepouts, enforced constraints, save on close

- Copper keepouts: a rectangle or polygon that copper must avoid, on all
  copper layers or one, with optional extra clearance. Routing avoids it,
  pours leave it empty, the rule check flags copper inside it, and Gerber
  export clears it.
- Constraint sets: board defaults plus named rule sets assigned per net, with
  net overrides. Physical, electrical (routed length, via count) and spacing
  rules for six different-net pair classes and same-net spacing. The router
  and copper fill use them. Units switch between mm and mil.
- Window zoom with Previous view, a Measure tool, rectangle and circle pours,
  pour boundary editing, and DRC update that centers the first error.
- Closing with unsaved work offers Save all here, Save files individually,
  Save as new project, or Close without saving. A failed or canceled save
  keeps the app open.
- The application menu is now the first item in the title bar.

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

## 0.9.12 and 0.9.13 — Save and upload safety

- Arduino uploads stop when the sketch could not be saved, instead of
  uploading an older copy.
- Python uploads keep file bytes exactly and need a saved project.
- Programmer uploads stay on the verified project and device.
- A failed save keeps the current project open instead of switching away.
- Renaming in the project tree waits for editor autosave, and a rename can no
  longer overwrite another sketch file.
- Project archives stop when edits could not be saved first.
- Multi-board builds save the active sketch before compiling.
- Crash-recovery copies are kept until the file is saved or discarded.
- Project replacement previews are checked again just before writing.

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
