import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

/**
 * 过滤 onnxruntime-web 自带的超大 WASM 产物（> 25MB 会超出 Cloudflare Pages 单文件限制），
 * 运行时由 lamaOnnx.ts 通过 wasmPaths 从 jsdelivr CDN 按需拉取对应版本。
 */
function stripOversizedOrtWasm(): Plugin {
  return {
    name: 'strip-oversized-ort-wasm',
    generateBundle(_options, bundle) {
      for (const fileName of Object.keys(bundle)) {
        if (/ort-wasm.*\.wasm$/i.test(fileName)) {
          delete bundle[fileName];
        }
      }
    },
  };
}

// Vite 工程配置：适配独立子域名部署、按需代码分片与多线程 WASM 加速响应头
export default defineConfig({
  plugins: [react(), tailwindcss(), stripOversizedOrtWasm()],
  base: '/',
  server: {
    headers: {
      'Cross-Origin-Opener-Policy': 'same-origin',
      'Cross-Origin-Embedder-Policy': 'credentialless',
    },
  },
  preview: {
    headers: {
      'Cross-Origin-Opener-Policy': 'same-origin',
      'Cross-Origin-Embedder-Policy': 'credentialless',
    },
  },
  optimizeDeps: {
    exclude: ['onnxruntime-web'],
  },
  worker: {
    format: 'es',
  },
});
