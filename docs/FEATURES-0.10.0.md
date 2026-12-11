# ElectriCAD 0.10.0 — Live current, real damage, full copilot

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

## Where to find it

- Wiring canvas (🔌 Wiring): **▶ Run**, then the **Simulator** bar under the canvas.
- AI copilot: right-hand pane, or **Ctrl+Shift+A**. Set a provider in
  **Settings → AI copilot**, then **Load model list** and **Test connection**.
- The [guide](GUIDE.md#watching-the-current-010) explains damage and repairs.
