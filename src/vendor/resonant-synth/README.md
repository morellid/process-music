# Resonant Synth (vendored Web build)

Built from [morellid/resonant-synth](https://github.com/morellid/resonant-synth) at commit `d324dcf` (PR #6 on top of the Web build of PR #5, both merged into main as `d319b18`): the instrument's C++ core compiled to WebAssembly, its AudioWorklet processor and its JavaScript API. MIT (see LICENSE). Do not edit these files here: change the synth in its own repository and copy a new build.

To update: in resonant-synth, `emcmake cmake -S . -B build-web && cmake --build build-web` (Emscripten 7.0.5, as its CI), copy `resonant-synth.js`, `resonant-processor.js` and `resonant.wasm` from `build-web/web/dist/` here (or take them from the CI artifact `resonant-synth-web`), and update the commit above. `resonant-synth.d.ts` here is ours: the API types this app relies on.
