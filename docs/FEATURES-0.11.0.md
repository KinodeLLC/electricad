# ElectriCAD 0.11.0 — 3D Design: make the case, the bracket and the robot too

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
