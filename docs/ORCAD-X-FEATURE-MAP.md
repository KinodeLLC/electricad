# OrCAD X 26.1 PCB feature map

This inventory was checked against the running OrCAD X Professional Plus 26.1 PCB editor on December 7, 2026. The inspected design was a blank board. A visible menu entry proves the command is offered by that installation; it does not prove that a licensed workflow ran successfully. ElectriCAD's status below describes working code in this repository, not menu mockups.

## What works in ElectriCAD now

| Area | Current workflow | Limit |
|---|---|---|
| Board outline | Set rectangular board dimensions, edit the outline, add mounting holes, export DXF | No arbitrary curves or imported MCAD profile |
| Placement | Place parts from the wiring canvas and edit positions | No constraint driven autoplace |
| Routing | Manual route, route all, per-net trace width/clearance/length/via rules, DRC | No differential-pair tuning, layer stack solver, or impedance engine |
| Copper and manufacturing | Gerber ZIP, drill, BOM, placement, assembly variants, part records, enclosure STL | No IPC-2581, ODB++, or fabrication panelization |
| Schematic | Wiring canvas and connectivity checks | No hierarchical multi-sheet schematic or OrCAD file import |
| Inspection | 2D PCB, 3D assembly/part view, dimensions, package and pin mapping, rule messages | No electromagnetic, thermal, or stress solver |

## PCB editor command inventory

| OrCAD area | Commands seen in the running app | ElectriCAD gap or next work |
|---|---|---|
| Standard File | New board/footprint/template footprint; open/recent/design directory; Symphony Connect; save/save as; import PADS, PADS Library, Altium PCB, Eagle PCB, pin delay; export libraries and pin delay; 3D export; file viewer; IP protection | Native board and library translators, project collaboration, protected exchange |
| Standard Edit/View | Undo/redo, cut/copy/paste/paste special, copy/paste layout, delete, preferences; panels/toolbars/full screen/zoom/expert layout | Full layout copy/paste and view presets |
| Standard Setup/Tools | Design parameters, backdrill, flex, differential pairs, cross-section, mechanical, material editor, canvas image, markup | Stackup, flex regions, backdrill, materials |
| Standard ECO | Schematic/PCB update, quickplace, placement import, outline draw, IDX/DXF/MCADX exchange | Formal forward/back annotation and exchange |
| Standard Manufacturing/Reports | Manufacturing export, placement, LiveDoc; shape islands, unassigned shapes, missing teardrops/tapers, dangling traces/vias/antenna | Full reporting and fabrication package validation |
| Standard Electrical Analysis | Constraint Manager and analysis workflows | Field and circuit solvers |
| Expert File/Import | File commands; netlist, MCAD, color/board parameters, techfile, clipboard, placement, translators | Native formats and exchange validation |
| Expert Setup | Application mode, design parameters, cross-section, lead editor, DFM wizard, constraint modes/sets, differential pairs, DC nets, dummy nets, blind/buried vias, colors, grids, origin, zones, bends, 3D view anchor, datatips | Rule-set inheritance, layer stackup, HDI/flex, manufacturing constraints |
| Expert Display | Visibility, colors, filters, highlighting, measurement and 3D canvas controls | Granular per-object/per-layer views and persistent query sets |
| Expert Outline | Design/plane/room outlines, package/route/wire/via/shape keepouts and keepins, package height, Z-copy | Keepout geometry and region-aware DRC |
| Expert Add/Edit | Lines, arcs, circles, rectangles, text, split planes, groups; move/copy/delete and object editing | Drawing primitives, plane splits, richer object editing |
| Expert Place | Manual placement, quickplace, mechanical/drawing symbols, autoplace, interactive placement, FSP, swap/autoswap, via arrays, refdes assignment, symbol updates | Constraint-aware placement and automated swaps |
| Expert Route | Connect, slide, smooth, delay tune, phase tune, fanout creation/copy/convert, structures, PCB router, resize/respace, teardrops/tapers, gloss | Length/delay matching, fanouts, differential pairs, route cleanup |
| Expert Shape | Polygon/rectangle/circle; isolation/cavity, frozen voids, boundary edits, unconnected copper removal, adjacent-layer voids, merge/freeze/unfreeze/bounding shapes, shape checks, line/shape conversion, dynamic parameters | Pour/void operations and shape-specific checks |
| Expert Check | Design status, elements/measure/properties/constraints, DRC update/window/waivers, database check | DRC waivers and database consistency checks |
| Expert Analyze | Workflow Manager, model browser/assignment/dump/refresh, preferences | SI/PI and other model-backed analyses |
| Expert Tools | Padstack/pad, derive connectivity, metal usage, import file manager, MCAD collaboration, topology extract, DRC browser, technology compare, markup | Padstack editor, topology extraction, collaboration |
| Expert Manufacture | Dimensions/drafting, backdrill, drill table/cross-section chart, refdes, silkscreen, thieving, cut marks, degassing, coupons, test points | Fabrication drawings, test-point planning, advanced DFM |
| Expert Export | Manufacturing, IPC-2581, Gerber, NC drill/route, ODB++, IPC-356, pick/place, FABMaster, test-point drill, PDF, MCAD, variants, panelization, reports, back annotation | Gerber/drill/placement/variants work; the other formats and panelization need real exporters |

## Expert side panels and toolbar

Expert Layout adds a Visibility panel with per-layer etch/via/pin/DRC switches, quick views for top and bottom placement, and saved views. Options selects an active class and subclass, including etch, manufacturing, silkscreen, soldermask, keepouts, dimensions, rigid-flex, and board geometry. Find filters object types and searches names or saved queries across nets, pins, buses, differential pairs, groups, regions, and properties. The toolbar exposes connection/slide/delay tuning, polygon/rectangular/circular shapes, drill tables, Gerber, cross-section, constraints, measurements, colors, and 3DX Canvas. ElectriCAD needs a comparable object/layer model before these controls can behave like OrCAD's.

The full-screen arrangement matters: the menu bar sits at the top; a single icon row directly below it runs left to right through File, Edit, Add, Place, Route, View, Setup, Display, Shape, Manufacture, and Misc tools. Document tabs are immediately below. The board canvas fills the center. Constraints, Find, Options, and Visibility are tabs in the right dock. Search and Command are tabs at bottom left. The bottom status strip shows Ready/Idle, active subclass, coordinates, units, pick mode, absolute/relative coordinates, filter, edit mode, DRC status, and selection count. No user drawing was changed during this audit.

| Toolbar position | Labeled controls observed | Action exposed by the control |
|---|---|---|
| Top, left: File | New, Open, Save | Create, open, save a design |
| Top: Edit | Move, Copy, Delete, Undo, Redo | Edit selected board objects; Undo/Redo were disabled on the blank board |
| Top: Add and Place | Line, Text, placement controls | Draw annotations and invoke placement |
| Top: Route | Connect (F3), Slide, Delay Tune | Route a connection, move routed copper, tune path delay |
| Top: View | All, Window, Fit (F2), In (F11), Out (F12), Previous, Refresh (F5), 3DX Canvas | Change the board view or open the 3D view |
| Top: Setup and Display | Colors (Ctrl+F5), Cross-Section, Constraints, Design Parameters, Elements (F4), Measure, Assign Colors, Highlight, Dehighlight | Configure the design and inspect or mark objects |
| Top: Shape | Polygon, Rectangular, Circular, Select Shape or Isolation/Cavity, Edit Boundary | Create and edit copper shapes |
| Top, right: Manufacture and Misc | Create Drill Table, NC Parameters, Gerber, Silkscreen, Reports, DRC Update, Markup | Prepare fabrication output and inspect checks |
| Right dock: Constraints | Object hierarchy; Electrical, Physical, Spacing, Same Net Spacing sets; Rule Set/Net Override modes | Assign rules by hierarchy or net and inspect rule values |
| Right dock: Find | Object type filters, saved query, find by name | Restrict picking and locate named objects |
| Right dock: Options | Active class and subclass | Choose which kind of geometry commands create or edit |
| Right dock: Visibility | Global on/off/last, top/bottom quick views, per-layer Etch/Via/Pin/DRC | Control visible objects and active layer selection |

Some icons in the row have no accessible name. Their action is left unverified rather than guessed from the artwork. Menu commands that share a labeled toolbar action are recorded in the command inventory above.

## Expert quick reports

Export → Quick Reports contains more than 70 individual entries. The visible names are grouped here so each report family has a tracked implementation target:

| Family | Entries observed |
|---|---|
| Parts and library | 3D Model Mapping, Assigned Function, Bill of Material, Bill of Material (Condensed), Component Pin, Component, Function Pin, Function, Module, Pad Shape Touch Usage, Padstack Definition, Padstack Usage, Placed Component, Pin Swap, Spare Function, Structure, Symbol Availability Check, Symbol Library Path, Symbol Pin, Unassigned Functions, Unplaced Components |
| Connectivity and routing | Dangling Lines/Via/Antenna, Diffpair Delta Length, Diffpair Gap, Etch Detailed Length, Etch Length by Constraint Region/Layer/Layer and Width/Net/Pin Pair, Net Loop, Net Short Properties, Net Single Pin and No Pin, Netin back annotation/non-back annotation, Netlist, Properties on Nets, Route Jumper, Unconnected Pins, Via List by Net/Net and Layer |
| Rules and manufacturing | Backdrill, Cross-Section, Design Rules Check, Design Rules Net Shorts Check, DFA DRC Modes/Summary, DFF DRC Modes/Summary, DFT DRC Modes/Summary, Film Area/Film Area Short, High Speed Adjacent Layer Keepouts, Missing Fillets, Missing Tapers, Poly Via, Shape Dynamic Status, Shape Islands, Shape No Net, Shape, Slot Hole, Testprep, Unused Blind/Buried Via, Waived DRC/Waived DRC Shorts |
| Project and drawing | Cadence Schematic Feedback, Design Partition, Summary Drawing, User Schedule back annotation |

ElectriCAD's PCB Reports panel currently checks copper islands, unassigned shapes, dangling traces, and dangling vias against its own model. Other entries above are inventory items, not implemented checks.

## Constraint panel observed

The running app exposes Electrical, Physical, Spacing, and Same Net Spacing constraint sets. Fields include stub length, maximum via count, minimum/maximum total etch length, minimum neck/line width, maximum neck length, differential-pair gaps/uncoupled length, via lists, and line/pin/via/shape spacing. ElectriCAD currently applies a smaller per-net rule set. Adding an input box for an unsupported rule would be misleading; each new rule needs geometry-aware checking and routing behavior.

## Verification rule

Call a feature complete only after opening a real design, making the edit, saving and reopening it, checking DRC, and inspecting the produced manufacturing file. Imported and exported formats need round-trip fixtures. Simulation requires an independently checked numerical model. Screenshots in this repository show interface views; they do not prove parity with OrCAD or a connected Arduino.
