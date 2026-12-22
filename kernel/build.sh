#!/bin/sh
# Builds the kernel and packs it into the module the app loads.
# Needs Rust with the wasm32-unknown-unknown target.
set -e
cd "$(dirname "$0")"
RUSTFLAGS="-C link-arg=-zstack-size=4194304 -C strip=symbols --remap-path-prefix=$HOME=. --remap-path-prefix=$PWD=." \
  cargo build --release --target wasm32-unknown-unknown
node -e '
const fs = require("fs");
const b = fs.readFileSync("target/wasm32-unknown-unknown/release/electricad_kernel.wasm");
fs.writeFileSync("../renderer/cad/kernel-native-wasm.js",
  "// Built from kernel/ by kernel/build.sh. Do not edit.\nexport default \"" + b.toString("base64") + "\";\n");
console.log((b.length / 1024).toFixed(0) + " KB");
'
