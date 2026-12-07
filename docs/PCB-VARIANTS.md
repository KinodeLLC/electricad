# PCB variants

Variants share the same board outline, component footprints, pads, and copper. Use a variant when a product ships with different populated parts or values on that same PCB.

1. Open the PCB view and select a variant in the assembly controls. The base variant starts with every part populated.
2. Add a variant, give it a useful name, then mark parts as populated or unpopulated. Override a value or sourcing fields for parts that use the same footprint and pinout.
3. Add variant-specific test steps and expected results.
4. Export manufacturing files. The Gerber and drill package describes the shared bare board. Each variant gets its own BOM, pick-and-place files, assembly manifest, and test checklist.

The exporter checks that variant references still exist in the current wiring-derived netlist. A stale reference blocks that variant's assembly export until it is fixed. Changing a footprint or pinout requires a separate PCB layout because the copper and pad positions would change.

The assembly manifest records populated and unpopulated references, value and sourcing overrides, and the variant test plan. Check the generated BOM and placement files before ordering, especially substitute parts and rotations.
