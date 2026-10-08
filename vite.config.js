import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { createReadStream, copyFileSync, existsSync, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";

// MediaPipe's WebAssembly runtime (for the webcam background effects) is
// served at /mediapipe in development and copied into the build, straight
// from node_modules, so the app works offline and nothing is fetched from
// a CDN. The .wasm files are large, so they are not committed.
const MEDIAPIPE_WASM = resolve("node_modules/@mediapipe/tasks-vision/wasm");
const MEDIAPIPE_FILES = [
  "vision_wasm_internal.js",
  "vision_wasm_internal.wasm",
  "vision_wasm_nosimd_internal.js",
  "vision_wasm_nosimd_internal.wasm",
];
function mediapipeRuntime() {
  let outDir = "dist";
  let building = false;
  return {
    name: "mediapipe-runtime",
    configResolved(config) {
      outDir = resolve(config.root, config.build.outDir);
      // Only real builds get the files (not the dev server or Vitest)
      building = config.command === "build" && !process.env.VITEST;
    },
    configureServer(server) {
      server.middlewares.use("/mediapipe", (req, res, next) => {
        const name = (req.url || "").split("?")[0].replace(/^\//, "");
        if (!MEDIAPIPE_FILES.includes(name)) return next();
        res.setHeader("Content-Type", name.endsWith(".wasm") ? "application/wasm" : "text/javascript");
        createReadStream(join(MEDIAPIPE_WASM, name)).pipe(res);
      });
    },
    closeBundle() {
      if (!building) return;
      const target = join(outDir, "mediapipe");
      mkdirSync(target, { recursive: true });
      for (const name of MEDIAPIPE_FILES) {
        const from = join(MEDIAPIPE_WASM, name);
        if (!existsSync(from)) throw new Error(`Missing ${from} — run npm install`);
        copyFileSync(from, join(target, name));
      }
    },
  };
}

// https://vitejs.dev/config/
export default defineConfig(async () => ({
  plugins: [react(), tailwindcss(), mediapipeRuntime()],

  test: {
    environment: "jsdom",
    include: ["src/**/*.test.{js,jsx}"],
  },

  // Vite options tailored for Tauri development and only applied in `tauri dev` or `tauri build`
  //
  // 1. prevent vite from obscuring rust errors
  clearScreen: false,
  // 2. tauri expects a fixed port, fail if that port is not available
  server: {
    port: 1420,
    strictPort: true,
    watch: {
      // 3. tell vite to ignore watching `src-tauri`
      ignored: ["**/src-tauri/**"],
    },
  },
}));
