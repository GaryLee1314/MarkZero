<div align="center">

# MarkZero Studio

**纯浏览器端侧 AI 去水印与数字隐私去痕工作台**

*100% Client-Side AI Watermark Remover · Lossless Reverse Alpha · Binary Metadata & Invisible Unicode Scrubber*

[![License: MIT](https://img.shields.io/badge/License-MIT-E5A93C?style=flat-square)](LICENSE)
[![React 19](https://img.shields.io/badge/React-19-894CAA?style=flat-square)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-Strict-3178C6?style=flat-square)](https://www.typescriptlang.org/)
[![ONNX Runtime Web](https://img.shields.io/badge/ONNX_Runtime-WASM_SIMD-211725?style=flat-square)](https://onnxruntime.ai/)

</div>

![MarkZero Studio Preview](docs/preview.jpg)

---

## 项目简介

**MarkZero Studio** 是一款完全运行在浏览器本地的开源去水印与数字隐私去痕工具。无需后端 GPU 服务器、无需安装 Python/CUDA 环境，所有图像修补、模型推理、二进制容器解析与隐形字符扫描均在用户本地沙盒中完成——**文件永不离开设备**。

---

## 核心特性

### 1. 交互式 Canvas 局部修补（双引擎端侧推理）
- **自研双图层掩膜编辑器**：支持自由画笔涂抹、矩形框选、笔刷半径实时调节、20 步 `Undo` 撤销栈、画布拖拽换图与处理前后左右拖动对比滑块。
- **极速扩散引擎（Telea FMM）**：纯 TypeScript 实现的 Fast Marching 边界向内梯度扩散算法，独立 Web Worker 后台运算，仅处理掩膜包围盒（ROI），毫秒级响应、零外部依赖。
- **LaMa ONNX 深度学习引擎**：在独立 `lama.worker.ts` 后台线程内通过 `onnxruntime-web` 运行 `lama_fp32.onnx`，开启 `SharedArrayBuffer` + WASM SIMD 多线程加速，配合 **Smart ROI Crop** 局部裁剪回贴避免大图压缩失真；内置 IndexedDB 模型缓存，也支持离线导入本地 `.onnx` 模型文件。

### 2. Gemini 可见水印无损还原
- 针对 Gemini 固定星标水印，利用归一化互相关（NCC）在 48×48 / 96×96 Alpha 模板间自适应定位。
- 基于反向 Alpha 混合公式 `original = (watermarked - α × 255) / (1 - α)` 数学逆向还原原始像素，附带暗部防过黑保护与相关性收敛控制，并支持**多图拖入批量队列 + ZIP 打包导出**。

### 3. 二进制容器元数据透视与无损剥离
- 不经过 Canvas 重绘压缩，直接在 `Uint8Array` / `DataView` 原始字节流层面扫描并剔除隐藏溯源块：
  - **JPEG**：剥离 `APP1` (EXIF/XMP)、`APP11` (JUMBF/C2PA)、`APP13` (IPTC/Photoshop)、`COM` 注释。
  - **PNG**：剥离 `tEXt`、`zTXt`、`iTXt`、`eXIf`、`caBX` (C2PA)，保留图像数据与色彩配置文件。
  - **WebP**：剥离 `EXIF`、`XMP `、`C2PA`，并自动同步更新 `VP8X` 扩展头标志位与 `RIFF` 文件长度头。
- 内置关键字识别，直观标出 **AI / C2PA 溯源特征** 与可剥离字节数。

### 4. 文本隐形水印工坊（透视 · 嵌入 · 溯源）
- **零宽版权水印嵌入（防抄袭取证）**：采用四进制零宽隐写（`U+200B/200C/200D/2060` + CRC8 校验帧），支持多段分散冗余植入（即便仅摘抄部分段落也能解码），并智能避开 Markdown 代码块与 URL 防止破坏代码。
- **透视解码与一键净化（Layer A）**：逐码位高亮零宽字符、Bidi 方向控制符、变体选择符与 16 种异形空格，自动解码还原隐藏版权署名或一键洗净纯文本。

---

## 端侧架构

```text
Browser Main Thread (React 19 + TypeScript + Tailwind v4)
 ├── MaskCanvasEditor ────► 双图层 Canvas 掩膜绘制 / ROI 提取 / Undo 栈
 ├── CompareSlider ───────► 处理前后零延迟像素对比滑块
 ├── MetadataInspector ───► 纯二进制 JPEG / PNG / WebP Chunk 扫描与无损重组
 └── TextSanitizerView ───► 逐码位隐形 Unicode 扫描与清洗
        │
        ▼ (Transferable ArrayBuffer 零拷贝传输)
Web Workers (后台隔离线程 · UI 保持 60fps 零卡顿)
 ├── imageProcessor.worker.ts ──► Gemini 反向 Alpha 还原 / Telea 快速修补
 └── lama.worker.ts ────────────► onnxruntime-web (WASM SIMD 多线程) + IndexedDB 缓存
```

---

## 本地开发与测试

环境要求：**Node.js >= 20**

```bash
# 安装依赖
npm install

# 启动本地开发服务器（已配置 COOP/COEP 响应头开启多线程 WASM）
npm run dev

# 类型检查与单元测试（Vitest）
npm run check
npm run test

# 构建生产静态产物（dist/）
npm run build
```

---

## Cloudflare Pages 部署指南

本项目为纯静态前端架构，构建插件已自动分离按需加载分片并确保所有产物均低于 Cloudflare Pages 25MB 单文件限制：

- **Build command**：`npm run build`
- **Build output directory**：`dist`
- **安全与多线程响应头**：已内置 [`public/_headers`](public/_headers)（包含 `Cross-Origin-Opener-Policy: same-origin` 与 `Cross-Origin-Embedder-Policy: credentialless`，确保线上正常开启 `SharedArrayBuffer` 加速）。

---

## 开源协议与致谢

本项目基于 [MIT License](LICENSE) 开源。部分算法、模型权重与检测规范参考或使用了社区开源成果，完整声明见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。

> 请仅将本工具用于处理您合法拥有版权或已获明确授权的个人内容隐私清洗与技术研究。
