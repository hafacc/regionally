import adapter from "@sveltejs/adapter-static";
import { sveltekit } from "@sveltejs/kit/vite";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";

function basePath(): "" | `/${string}` {
  const base = process.env.VITE_BASE_PATH ?? "";
  if (base !== "" && !base.startsWith("/")) {
    throw new Error("VITE_BASE_PATH must be empty or start with a slash");
  }
  return base as "" | `/${string}`;
}

export default defineConfig({
  plugins: [
    tailwindcss(),
    sveltekit({
      compilerOptions: { runes: true },
      // `404.html` is what GitHub Pages serves for a path that names no file.
      adapter: adapter({ pages: "out", assets: "out", fallback: "404.html" }),
      paths: { base: basePath(), relative: false },
    }),
  ],
  // The Firebase SDK and the county atlas are each one large chunk, which is
  // known and not news.
  build: { target: "es2022", chunkSizeWarningLimit: 1000 },
  worker: { format: "es" },
  server: { port: 3000 },
});
