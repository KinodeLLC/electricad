# ElectriCAD hands-on demos

These demos use the Windows app. The screenshots below show the editor, wiring
canvas, and PCB view. Board controls and available connections depend on the
device and its installed board core.

![Editor and live board](screenshots/electricad-editor.png)

## Demo 1: Connect an Arduino Mega and read its program

1. Plug in the Mega with a USB data cable. ElectriCAD scans continuously. The
   device button at the top shows the board and COM port when identified. The
   app shows a small notice when a device is added or removed.
2. If several devices are present, click that device button and choose the
   Mega. Check that the board button says **Arduino Mega 2560**.
3. Click **Read program…**. Choose **Program flash (compiled code)**, then
   **AVR assembly if available, otherwise Intel HEX**. Choose **USB / selected
   board port** and click **Continue**.
4. The readback replaces the text in the *active editor tab*. The sketch file
   on disk is untouched. The active tab's name changes and a dot shows unsaved work.
5. Use **File → Save** or **File → Save As…** to save the assembly or HEX text.
   To keep the exact compiled bytes as Intel HEX while viewing assembly,
   right-click the readback tab and choose **Save raw Intel HEX…**. You can
   reopen the saved file from **Files**; other open tabs remain available.

The board stores compiled machine code, not the original `.ino` source.
Assembly is useful for inspection, and HEX is a compiled-image backup. A
bootloader or chip lock bits can prevent readback. ElectriCAD currently has a
verified read path for AVR boards; the Mega's USB bootloader is one supported
route, and the dialog also lists external programmers provided by its core.

### Save work when closing

If an editor tab has unsaved changes or a file was created during this session,
closing ElectriCAD opens a save choice. **Save all here** writes edited tabs to
the current project. **Save files individually…** opens Save As for each file.
**Save as new project…** copies the current project and the open editor text
into a separate project. Cancel leaves the app open. A failed or canceled save
also leaves it open. **Close without saving** discards unsaved editor text;
files already written to disk remain in the current project.

### If the Mega does not appear

- Confirm Windows shows a COM port and try a known USB data cable and another
  USB port. A charge-only cable cannot carry serial data.
- For **Unknown USB Device (Device Descriptor Request Failed)** / Code 43,
  Windows could not read the device descriptor. Check the cable, connector,
  port, and board before looking for a serial driver.
- If Windows reports a missing driver for a recognized supported USB device,
  ElectriCAD asks Windows to rescan its installed driver store. If Windows
  finds no match, use Windows Update or the device maker's signed driver.
  ElectriCAD cannot install a driver that Windows does not have.
- Close other serial monitors that may be using the COM port. The app releases
  its own monitor before a read or upload and reconnects it afterward.

## Demo 2: Flash a compiled image

1. Select the exact board and port. Get a compiled `.hex`, `.bin`, or `.uf2`
   built for that board.
2. Click **Flash firmware…** and choose the image. Pick the USB port or a
   supported programmer from the board core.
3. Read the confirmation: it shows the file, board, and connection. Click
   **Flash firmware** to replace the current program.
4. Watch **Output** for the result. ElectriCAD will not start the operation if
   it cannot release a serial port it owns.

The board core must provide an upload recipe for that image and connection.
This does not claim every USB device is flashable through one generic method.

## Demo 3: Debug and ask the AI copilot

1. Open an Arduino sketch, select its board, then open the **Debug** panel.
2. **Start live debugger** checks whether the installed board core and probe
   support Arduino CLI debugging. If they do, ElectriCAD builds the sketch and
   opens the debugger. Use breakpoints, step controls, registers, stack, and
   expression evaluation in that panel.
3. For a vendor probe with a running GDB server, choose **Connect GDB** and
   provide the chip's GDB executable, a matching `.elf` with symbols, and the
   server address such as `127.0.0.1:3333`.
4. Open **Settings → AI Copilot** and choose a provider. Enter an API key for
   Anthropic, OpenAI, Google Gemini, xAI, Mistral, Groq, OpenRouter, or a
   custom OpenAI-compatible endpoint. Ollama uses a local server. Codex CLI
   uses its separately installed, locally signed-in ChatGPT account.
5. Type a question in the **AI Copilot** chat, such as “Why did this breakpoint
   stop here?” With **ctx** on, the chat receives the open code, selection,
   board, live pins, serial output, compile errors, and debugger state when
   available.

A Mega's normal USB serial cable cannot provide live JTAG debugging by
itself. A compatible hardware probe, target support, and working debugger
server are needed. A chat subscription from another AI provider is not an API
key; use that provider's API access or the supported local Codex CLI sign-in.

## Demo 4: Choose a local Git repo and hosting remote

1. Open the **Git** side panel and click **Choose local repo…**. Use the
   current project, pick another listed project, or browse to a folder that
   already contains a local repository.
2. If the selected folder has no `.git` repository, click **Initialize
   repository**. This creates a local repository in that folder.
3. Click **Remote…**. Select **GitHub**, **GitLab**, or **Bitbucket** and enter
   `owner/repo`, or select **Custom or self-hosted** and enter a full Git URL.
   The panel shows the resulting `origin` URL.
4. Enter a commit message, commit the files you want, then **Push**. **Fetch**
   checks the remote without changing local files; **Pull** brings down new
   commits when a fast-forward is possible.

Choosing the local folder and setting its remote are separate actions. The
hosting picker sets a Git URL; it does not create a hosting account or grant
provider access. Git for Windows and working credentials are needed for
authenticated remote operations.

## Demo 5: Remember a device and capture serial data

1. Click the device button, then **Manage devices…**. Give the board a nickname,
   mark it as a favorite, and set its preferred baud rate and line ending.
2. Turn on **Auto-open serial** if you want the monitor to reconnect when that
   device appears. The manager also shows USB IDs and connection history.
3. Open **Serial port tools…** from the device menu. View receive and send
   counters, then start a text, CSV, or JSONL capture. Stop capture when done.

## Demo 6: Work with code and tabs

1. Open **Ctrl+Shift+P** and search for **Trim trailing whitespace**, **Convert
   to LF**, or **Insert timestamp**. Editor changes can be undone.
2. Select several lines and use **Reverse selected lines** or **Remove duplicate
   selected lines**. Copy selected code as a Markdown block when sharing it.
3. Use the palette to move the active tab left or right, or close tabs on one
   side. Unsaved tabs ask before they close.

## Demo 7: Inspect a build and use advanced Git

1. Open **Ctrl+Shift+P** and run **Inspect firmware image…**. Choose a HEX, UF2,
   ELF, or binary file to see its size, hash, and format details.
2. Run **Compare firmware images…** to see where two builds differ, or **Project
   health report…** to check the open project's files and board selection.
3. In the **Git** panel, choose a local repository and open **⋯ More**. Browse
   tags, stashes, file history, remote branches, worktrees, and diff statistics.

The [0.9.16 feature guide](FEATURES-0.9.16.md) lists every new action.

## Demo 8: Shape, route, and inspect a PCB

1. Open **Wiring**, place the parts you need, and connect them. Open **PCB**
   and click **From canvas** to bring in its parts and nets.
2. Click **Board** or clear the selection. Set the width, height, and outline
   shape. Use rounded or chamfered corners, an ellipse, or **Custom polygon**;
   custom vertices are entered as `x,y` pairs in millimetres.
3. Add or move mounting holes with **Hole** or **Corner holes**. The board side
   panel shows their positions and drill diameters.
4. Click **Keepout** to set a rectangle that copper must avoid. Choose all
   copper layers or one layer and set any extra clearance. Select the purple
   outline or its entry under **Copper keepouts** to edit it; **Edit vertices**
   makes a polygon. Routing avoids the region, copper pours leave it empty,
   and the rule check flags copper already inside it. Gerber export clears the
   keepout polygon and its extra clearance from the selected copper layers.
5. Place parts, then click **Route all** to connect open nets. The result is one
   undo step. Check the remaining open connections and design-rule messages;
   finish complex routes with the manual **Route** tool.
6. Select a trace, via, hole, text, pour, or keepout and use **Copy**, **Paste**,
   or **Duplicate** (Ctrl+C, Ctrl+V, Ctrl+D). Each new item is one undo step.
   Parts stay linked to the wiring canvas and are copied there.
7. In **Layers**, switch visibility, save a named view, or use Top, Bottom,
   All, and Copper-only presets. Saved views keep layer colors and the active
   copper layer with the project.
8. Use the **Nets** list to highlight a net. Cycle through the right-side 3D
   assembly and part views to inspect footprint sizes, pad locations, and pin
   spacing. Unknown body heights are identified as unknown.
9. Click **Window** and drag over an area to zoom; **Previous** restores the
   earlier view. **Measure** takes two clicks and reports distance and offsets
   without changing the board. Use **Rectangle** or **Circle** to drag a copper
   pour, or select a pour and choose **Edit boundary** to change its vertices.
10. Click **DRC update** to recalculate rule errors and center the first marker.
    Export Gerbers for fabrication, or **DXF outline** for mechanical CAD.

## Demo 9: Make and print an enclosure

1. Finish the PCB size and mounting holes. Click **3D enclosure…** in the PCB
   toolbar. Set side clearance, wall and base thickness, inside height, lid
   thickness, and PCB standoff height in millimetres.
2. Save the base and lid STL files. Open them in your printer's slicer, orient
   them, choose the printer and material profile, and save sliced G-code.
3. If your printer uses OctoPrint, click **Print G-code…**, choose the sliced
   file, and enter the server URL and your user API key. Choose **Upload only**
   or **Upload and start print** in the confirmation.

The enclosure is a parametric starting point. Check connector openings,
component height, and the printed fit before relying on it for an assembly.
STL files contain geometry; they are not printer-ready G-code.

## Demo 10: Variants and design checks

1. In **Wiring**, click **Check wiring**. Click an issue or connected net to
   find its pins on the canvas. Fix stale wires, wrong pin names, and duplicate
   references before making the PCB.
2. In **PCB**, click **From canvas**, then **Constraints**. Choose **Rule Set**
   to edit board defaults or create a named set. Choose **Net Override** to
   assign a set to a net and add exceptions. Blank values inherit the assigned
   set and board defaults. Switch **Units** between mm and mil as needed.
3. Under **Electrical**, set maximum stub length, maximum vias, and optional
   minimum and maximum total routed length. Under **Physical**, set minimum
   line width and an allowed neck width and length. Differential-pair rules
   apply to matching net names such as `DATA_P` and `DATA_N`; set primary and
   neck gaps, maximum uncoupled length, and maximum routed length there.
   **DRC Modes** changes whether each rule category runs and which copper
   layers it covers. The reference panel's schedule and gather selectors are
   shown disabled until those features exist.
   The differential-pair check uses parallel trace geometry and a practical
   coupling-distance threshold; it is a layout check, not signal-integrity
   simulation.
4. Under **Spacing · different nets**, set clearances for
   line, pad, and copper-shape pairs on different nets. **Same-net spacing**
   checks separate lines and pads on the same net; 0 allows them to touch.
   Vias follow pad rules. The DRC and router use these values, and copper pours
   pull back from other nets using the shape spacing rules.
5. Select a part and review its footprint, pad numbers, package, and datasheet.
   Record a revision and datasheet URL in **Part record**, then mark the exact
   package and pinout approved. A later footprint or pin mapping change clears
   that approval until checked again.
6. In **Assembly variant**, add a named option. Select each part that changes
   and set **Populate**, value, or supplier part number. Add test steps for that
   product option. The copper and footprints remain shared.
7. Click **Export**. The Gerber zip is the common bare board. The `fab/variants/`
   folders contain each variant's BOM, placement CSVs, assembly manifest, and
   test checklist. The active variant's files also appear at the top of `fab/`.

The [variant guide](PCB-VARIANTS.md) explains shared-layout limits. Electrical
and manufacturing checks do not replace circuit simulation, field solving,
thermal analysis, or a final fabrication review.

Open **Reports** in the PCB toolbar to inspect unplaced parts, single-pin and
empty nets, drill counts by size and type, via counts by net, and open routing
spans. The open-span distance is a straight-line lower bound, not the final
trace length. Click a report row with a board location to center that point.

## More to try

The pictures below show the editor and workspace layout. They do not show a
connected board, a populated PCB, or assembly variants.

| Wiring and simulation | PCB layout |
|---|---|
| ![Wiring canvas](screenshots/electricad-wiring.png) | ![PCB editor](screenshots/electricad-pcb.png) |

Open **Wiring**, place parts, wire them to board pins, and run the simulator.
Open **PCB** to place footprints, route copper, run the rule check, and export
manufacturing files. The [full guide](GUIDE.md) covers both workflows.
