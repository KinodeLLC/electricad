# Third-party software in the 3D workspace

ElectriCAD is GPL-3.0-or-later. The 3D workspace uses these separate packages,
installed unmodified from npm. Their files sit under `node_modules` in the
installed app and can be replaced with your own builds.

| Package | What it does | Licence | Source |
|---|---|---|---|
| replicad 1.2.2 | Geometry functions | [MIT](docs/licenses/replicad-MIT.txt), copyright 2023 QuaroTech Sàrl | https://github.com/sgenoud/replicad |
| replicad-opencascadejs 1.2.1 | Open CASCADE Technology compiled to WebAssembly | [LGPL-2.1](docs/licenses/LGPL-2.1.txt), with the Open CASCADE exception | https://github.com/sgenoud/replicad and https://github.com/Open-Cascade-SAS/OCCT |
| @mujoco/mujoco 4.2.0 | Physics for the Motion tab | [Apache-2.0](docs/licenses/Apache-2.0.txt), copyright DeepMind Technologies Limited | https://github.com/google-deepmind/mujoco |
| three 0.159.0 | 3D drawing | MIT, copyright three.js authors | https://github.com/mrdoob/three.js |

The geometry engine is reached through one file, `renderer/cad/kernel-occ.js`.
[docs/CAD-ENGINE.md](docs/CAD-ENGINE.md) lists the functions a replacement has
to offer.
