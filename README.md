# MarkZero Studio // 净痕工坊

纯浏览器端侧运行的 **AI 去水印与数字隐私去痕工作台**。零服务端上传、零后端 GPU 依赖，可静态部署于 Cloudflare Pages 并作为独立在线应用接入个人作品集。

## 核心能力

1. **自由涂抹局部修补（Canvas + 双推理引擎）**
   - 自研双图层 Canvas 掩膜编辑器（支持自由画笔、矩形框选、笔刷大小调节、20 步 Undo 撤销栈、实时对比滑块）。
   - **极速扩散引擎（Telea FMM）**：纯前端 Web Worker 执行，毫秒级响应，零模型下载。
   - **端侧深度学习引擎（LaMa ONNX）**：基于 `onnxruntime-web` 在浏览器内运行 `lama_fp32.onnx`（自动优选 WebGPU，平滑回退 WASM），内置 IndexedDB 持久化缓存与智能 ROI 局部裁剪回贴，支持导入本地 `.onnx` 模型文件。

2. **Gemini 无损反向 Alpha 还原**
   - 针对 Gemini 固定角标水印，通过归一化互相关（NCC）自适应定位 48×48 / 96×96 模板，使用 `original = (watermarked - α × 255) / (1 - α)` 数学级无损还原原像素，带多遍防过黑保护。

3. **二进制元数据无损剥离 & 隐形字符透视**
   - **图像元数据透视器**：纯二进制解析并直接剔除 JPEG (`APP1/APP11/APP13/COM`)、PNG (`tEXt/zTXt/iTXt/eXIf/caBX`)、WebP (`EXIF/XMP/C2PA` + `VP8X` 标志位更新) 中的隐藏信息，不经重压缩、100% 保留原始像素。
   - **文本隐形水印“照妖镜”（Layer A）**：逐码位检测零宽空格 (`U+200B`)、双向控制符 (`Bidi`)、变体选择符、Tag 保留字符及 16 种异形空格并可视化高亮，一键净化复制。

## 本地开发与校验

```bash
npm install
npm run dev      # 启动本地开发服务器
npm run check    # TypeScript 类型检查
npm run test     # 运行 Vitest 单元测试
npm run build    # 生成生产环境静态产物 dist/
```

## 开源协议与致谢

本项目采用 **MIT License** 开源。第三方模型与算法致谢详见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。
