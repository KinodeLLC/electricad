# OrCAD X 26.1 PCB feature map

This inventory was checked against the running OrCAD X Professional Plus 26.1 PCB editor on December 7, 2026. The inspected design was a blank board. A visible menu entry proves the command is offered by that installation; it does not prove that a licensed workflow ran successfully. ElectriCAD's status below describes working code in this repository, not menu mockups.

## What works in ElectriCAD now

| Area | Current workflow | Limit |
|---|---|---|
| Board outline | Set board dimensions and polygon outline, add mounting holes and layer-scoped copper keepouts, export DXF | No arbitrary curves or imported MCAD profile |
| Placement | Place parts from the wiring canvas and edit positions; copy, paste and duplicate board copper and annotations | No constraint driven autoplace or multi-object groups |
| Routing | Manual route, route all, board and per-net trace width/clearance/length/via rules, pair-specific pad/line/shape clearance, DRC | No differential-pair tuning, layer stack solver, or impedance engine |
| Copper and manufacturing | Gerber ZIP, drill, BOM, placement, assembly variants, part records, enclosure STL | No IPC-2581, ODB++, or fabrication panelization |
| Schematic | Wiring canvas and connectivity checks | No hierarchical multi-sheet schematic or OrCAD file import |
| Inspection | 2D PCB with saved layer views, 3D assembly/part view, dimensions, package and pin mapping, rule messages and manufacturing reports | No electromagnetic, thermal, or stress solver |

## PCB editor command inventory

| OrCAD area | Commands seen in the running app | ElectriCAD gap or next work |
|---|---|---|
| Standard File | New board/footprint/template footprint; open/recent/design directory; Symphony Connect; save/save as; import PADS, PADS Library, Altium PCB, Eagle PCB, pin delay; export libraries and pin delay; 3D export; file viewer; IP protection | Native board and library translators, project collaboration, protected exchange |
| Standard Edit/View | Undo/redo, cut/copy/paste/paste special, copy/paste layout, delete, preferences; panels/toolbars/full screen/zoom/expert layout | PCB object copy/paste, saved layer views, window zoom and previous view work; group copy/paste remains |
| Standard Setup/Tools | Design parameters, backdrill, flex, differential pairs, cross-section, mechanical, material editor, canvas image, markup | Stackup, flex regions, backdrill, materials |
| Standard ECO | Schematic/PCB update, quickplace, placement import, outline draw, IDX/DXF/MCADX exchange | Formal forward/back annotation and exchange |
| Standard Manufacturing/Reports | Manufacturing export, placement, LiveDoc; shape islands, unassigned shapes, missing teardrops/tapers, dangling traces/vias/antenna | Basic copper and netlist reports work; fabrication drawings, teardrop checks, and full package validation remain |
| Standard Electrical Analysis | Constraint Manager and analysis workflows | Field and circuit solvers |
| Expert File/Import | File commands; netlist, MCAD, color/board parameters, techfile, clipboard, placement, translators | Native formats and exchange validation |
| Expert Setup | Application mode, design parameters, cross-section, lead editor, DFM wizard, constraint modes/sets, differential pairs, DC nets, dummy nets, blind/buried vias, colors, grids, origin, zones, bends, 3D view anchor, datatips | Named rule-set inheritance and per-net overrides work; layer stackup, HDI/flex, manufacturing constraints remain |
| Expert Display | Visibility, colors, filters, highlighting, measurement and 3D canvas controls | Granular per-object/per-layer views and persistent query sets |
| Expert Outline | Design/plane/room outlines, package/route/wire/via/shape keepouts and keepins, package height, Z-copy | Layer-scoped copper keepouts now block routing, clip pours and raise DRC; package, room, keepin and height regions remain |
| Expert Add/Edit | Lines, arcs, circles, rectangles, text, split planes, groups; move/copy/delete and object editing | Drawing primitives, plane splits, richer object editing |
| Expert Place | Manual placement, quickplace, mechanical/drawing symbols, autoplace, interactive placement, FSP, swap/autoswap, via arrays, refdes assignment, symbol updates | Constraint-aware placement and automated swaps |
| Expert Route | Connect, slide, smooth, delay tune, phase tune, fanout creation/copy/convert, structures, PCB router, resize/respace, teardrops/tapers, gloss | Length/delay matching, fanouts, differential pairs, route cleanup |
| Expert Shape | Polygon/rectangle/circle; isolation/cavity, frozen voids, boundary edits, unconnected copper removal, adjacent-layer voids, merge/freeze/unfreeze/bounding shapes, shape checks, line/shape conversion, dynamic parameters | Polygon, rectangle and circle pours plus vertex boundary editing work; advanced void and shape operations remain |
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

## Do not confuse similar controls

| OrCAD control | ElectriCAD control | Actual difference |
|---|---|---|
| Constraints dock | PCB constraint section | ElectriCAD now has named sets, net assignments, overrides, and separate electrical, physical, and spacing fields. It still lacks OrCAD's complete object hierarchy, per-layer type matrix, and Basic/Advanced rule breadth. The implemented fields feed DRC, routing, or copper fill. |
| Spacing value 5.00 in the captured OrCAD window | ElectriCAD default 0.2 | OrCAD's status bar is set to mils: 5 mil = 0.127 mm. ElectriCAD stores board geometry in mm; these numbers must be converted before comparing. |
| Ctrl+D (Delete) | Ctrl+D (Duplicate) | The shortcut has a different meaning. ElectriCAD also has Delete/Backspace for deletion. |
| File Save | Board autosave | File Save handles editor files. PCB geometry currently saves to `pcb.json` after edits; it has no separate board Save command. |
| 3DX Canvas | 3D parts preview | The 3D parts preview does not display full routed copper or fabrication layers. |
| Pin/via subtype spacing | Pad spacing | ElectriCAD currently groups pins and vias into a pad class. It does not enforce OrCAD's full by-layer pin/via matrix. |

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

The running app exposes Electrical, Physical, Spacing, and Same Net Spacing constraint sets. Fields include stub length, maximum via count, minimum/maximum total etch length, minimum neck/line width, maximum neck length, differential-pair gaps/uncoupled length, via lists, and line/pin/via/shape spacing. ElectriCAD now enforces board and net limits for total routed length and via count, and checks six pair classes for different-net copper and three for separate same-net lines and pads; the router and copper fill use the relevant spacing values. Its length rule counts all trace branches in a net, matching the label in the app; it does not measure pin-to-pin path delay. OrCAD's full rule-set hierarchy, layer-specific matrix, differential-pair, and timing controls remain. Adding an input box for an unsupported rule would be misleading; each new rule needs geometry-aware checking and routing behavior.

## What the observed controls do

The menu and panel names above were **observed in the installed 26.1 editor**. The behavior below is supported by Cadence's published guides, which sometimes demonstrate an earlier OrCAD X release or the Presto editor. Exact defaults, command availability, and license entitlements in this particular installation still need a live design test.

| Observed control or family | Documented behavior | Source |
|---|---|---|
| Constraint Manager: Electrical, Physical, Spacing, Same Net Spacing | Electrical rules cover wiring topology, length, delay, vias, and related signal requirements. Physical rules set widths, neck widths, and permitted vias. Spacing rules set clearances between objects on different nets. Same Net Spacing handles clearances among objects on the same net. Reusable constraint sets can be assigned to nets, classes, groups, or regions; a more specific assignment can override a broad rule. | [Cadence Constraint Manager tutorial](https://resources.pcb.cadence.com/blog/2024-how-to-use-the-constraint-manager-in-orcad-x), [Cadence Constraint Management Guide, part 1](https://resources.pcb.cadence.com/i/1526746-orcad-x-constraint-management-guide-part-1), [Cadence trace-length guide](https://resources.pcb.cadence.com/orcad-x-pdf-resources/jbj-blog-04) |
| Constraints dock: Rule Set, Net Override, Object Hierarchy | The visible modes expose a reusable rule-set view and a net-specific view. Cadence documents creating a CSet, assigning it to a net or class, and applying rules at different levels of a hierarchy. The exact precedence of every object type in this dock was **not** exercised on the blank board. | [Cadence Constraint Management Guide, part 1](https://resources.pcb.cadence.com/i/1526746-orcad-x-constraint-management-guide-part-1), [part 4](https://resources.pcb.cadence.com/orcad-x-pdf-resources/part-4-of-5) |
| Electrical fields: stub length, via count, total etch length | A maximum stub rule limits branch length; maximum via count limits transitions; minimum and maximum etch-length rules check routed conductor length. The guide shows an electrical CSet assigned to a net and then reports maximum, actual, and margin values. These are checks against routed geometry, not plain metadata fields. | [Cadence Constraint Management Guide, part 3](https://resources.pcb.cadence.com/orcad-x-pdf-resources/part-3-of-5), [Cadence trace-length guide](https://resources.pcb.cadence.com/orcad-x-pdf-resources/jbj-blog-04) |
| Physical and spacing fields: width, neck, differential-pair gap, pin/line/via/shape clearances | Physical constraints govern trace width, neck width, and routing geometry. Spacing constraints supply object-pair clearances. Dynamic copper shapes use those clearances when pulling back from other nets, while same-net rules affect connected copper. Differential-pair controls address paired-line width, spacing, and phase or length matching. | [Cadence physical-rule guide](https://resources.pcb.cadence.com/home/col/rc/how-to-define-physical-rules-in-orcad-x), [Cadence air-gap guide](https://resources.pcb.cadence.com/home/col/rc/jbj-blog-03), [Cadence Constraint Management Guide, part 3](https://resources.pcb.cadence.com/orcad-x-pdf-resources/part-3-of-5) |
| Route: Connect, Slide, Delay Tune, Phase Tune | Connect draws electrical traces between terminals of a net. Slide adjusts existing routed copper. Delay Tune adds length to a shorter connection to meet a timing or length rule; its options control the tuning geometry. Phase tuning compensates skew between the two conductors of a differential pair. A menu entry alone does not establish whether the selected design has the necessary constraints or whether the command is licensed. | [Cadence high-speed routing guide](https://resources.academic.cadence.com/pcb-design-and-analysis-resources/2025-high-speed-trace-routing), [Cadence differential-pair guide](https://resources.pcb.cadence.com/home/col/rc/differential-pair-routing-for-signal-integrity-and-emi), [Cadence getting-started guide](https://resources.academic.cadence.com/pcb-design-and-analysis-resources/2025-getting-started-with-orcad-x) |
| Route: fanout, automatic routing, smooth/gloss, resize/respace | Fanout creates pin escape connections, commonly for dense packages; routing tools can be interactive or automatic; smooth/gloss operations reduce awkward route geometry. The exact scope and algorithms of each submenu item were not verified in this installation. | [Cadence OrCAD X product sheet](https://resources.pcb.cadence.com/design-data-management-page/col/design-data-management/orcad-x-pcb-design-platform), [Cadence fanout demonstration](https://resources.pcb.cadence.com/orcad-x-pcb-design-videos/orcad-x-how-to-fanout-command), [Cadence routing guide](https://resources.academic.cadence.com/pcb-design-and-analysis-resources/2025-high-speed-trace-routing) |
| Shape: polygon, rectangle, circle, void, boundary, freeze, island checks | These commands create and edit copper areas, including voids and boundaries. Cadence describes dynamic shapes as copper that responds to nearby traces, vias, and shapes according to spacing and same-net rules. Freeze, merge, and adjacent-layer void entries were visible, but their precise 26.1 results still need a board fixture. | [Cadence air-gap guide](https://resources.pcb.cadence.com/home/col/rc/jbj-blog-03), [Cadence Constraint Management Guide, part 2](https://resources.pcb.cadence.com/i/1532919-orcad-x-constraint-management-guide-part-2) |
| Check: DRC update, window, waivers, database check | DRC compares routed and placed geometry with the configured rules. Cadence shows refreshing DRCs after changing a net's CSet; the observed menu separately offers a windowed update and waivers. Waiver persistence and database-check behavior have not been verified on a populated board. | [Cadence cross-selection tutorial](https://resources.pcb.cadence.com/view-all/2024-cross-select-components-in-orcad-x), [Cadence product sheet](https://resources.pcb.cadence.com/design-data-management-page/col/design-data-management/orcad-x-pcb-design-platform) |
| Manufacture and Export: drill, Gerber, IPC-2581, ODB++, drawings, DFM/DFT | Gerber carries layer artwork; NC drill carries hole locations and tools; BOM and placement outputs support assembly; IPC-2581 and ODB++ are richer manufacturing exchanges. Cadence describes LiveDoc drawings, DFM checks for fabrication/assembly/test, and a configurable batch output generator. The installed menus show these commands, but no output from this installation was inspected. | [Cadence manufacturing-file guide](https://resources.pcb.cadence.com/blog/2025-pcb-manufacturing-files), [Cadence product sheet](https://resources.pcb.cadence.com/design-data-management-page/col/design-data-management/orcad-x-pcb-design-platform) |

The sources establish the purpose of the tool families, not parity between editions. Cadence's [26.1 announcement](https://community.cadence.com/cadence_blogs_8/b/pcb/posts/cadence-orcad-x-and-allegro-x-26-1-is-now-available) describes the release, but it does not validate every command in this specific license. Commands such as automatic routing, advanced analysis, and some manufacturing outputs remain **capability unverified here** until exercised and their resulting files or measurements inspected.

## Verification rule

Call a feature complete only after opening a real design, making the edit, saving and reopening it, checking DRC, and inspecting the produced manufacturing file. Imported and exported formats need round-trip fixtures. Simulation requires an independently checked numerical model. Screenshots in this repository show interface views; they do not prove parity with OrCAD or a connected Arduino.
