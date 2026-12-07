# 第三方开源组件与模型声明 (Third-Party Notices)

本项目遵循 MIT 开源协议发布，其中部分算法参考或集成了以下开源项目与公开模型，特此致谢并保留其原始许可约束：

1. **Gemini 反向 Alpha 混合参考实现**
   - 来源：`GargantuaX/gemini-watermark-remover`（MIT License）
   - 说明：保留其公开的 48×48 / 96×96 水印 Alpha 模板基准数据及反向 Alpha 数学求解原理，并在此基础上使用 TypeScript 与 Web Worker 进行工程重构。

2. **LaMa 图像局部修补模型与推理适配**
   - 原论文与权重：`advimman/lama`（Apache-2.0 License）
   - ONNX 浏览器导出：`Carve/LaMa-ONNX`（`lama_fp32.onnx`）
   - 推理运行时：`onnxruntime-web`（MIT License）

3. **AI 溯源与隐形标记研究参考**
   - 来源：`guillaumemeyer/watermarks-remover`（MIT License）
   - 说明：纯浏览器端文本 Layer A 隐形 Unicode 码位清单与图片容器（JPEG/PNG/WebP）C2PA/EXIF/XMP 元数据块结构规范参考自该项目的公开研究文档与规范。

4. **字体与基础库**
   - `@fontsource-variable/*`（SIL Open Font License 1.1）
   - `lucide-react`（ISC License）、`jszip`（MIT / GPLv3 dual license）
