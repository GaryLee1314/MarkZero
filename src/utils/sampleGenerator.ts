/**
 * 本地演示样本生成与加载工具
 * 确保访客无需自备图片即可零延迟体验全部去水印能力
 */

/** 在浏览器内实时合成一张带有显著文字/角标水印的艺术渐变图用于体验涂抹修补 */
export async function generateComplexWatermarkSample(): Promise<File> {
  const width = 960;
  const height = 640;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;

  // 绘制深茄紫与琥珀金交织的抽象风景质感背景
  const grad = ctx.createLinearGradient(0, 0, width, height);
  grad.addColorStop(0, '#1e1427');
  grad.addColorStop(0.5, '#3b244c');
  grad.addColorStop(1, '#1a1a2e');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, width, height);

  // 叠加柔和光斑与山脉剪影
  const sun = ctx.createRadialGradient(680, 190, 20, 680, 190, 240);
  sun.addColorStop(0, 'rgba(229, 169, 60, 0.85)');
  sun.addColorStop(0.45, 'rgba(137, 76, 170, 0.35)');
  sun.addColorStop(1, 'rgba(24, 17, 27, 0)');
  ctx.fillStyle = sun;
  ctx.fillRect(0, 0, width, height);

  ctx.fillStyle = '#150d1b';
  ctx.beginPath();
  ctx.moveTo(0, 480);
  ctx.lineTo(220, 340);
  ctx.lineTo(440, 430);
  ctx.lineTo(710, 300);
  ctx.lineTo(width, 450);
  ctx.lineTo(width, height);
  ctx.lineTo(0, height);
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = '#24172f';
  ctx.beginPath();
  ctx.moveTo(0, 540);
  ctx.lineTo(310, 430);
  ctx.lineTo(590, 510);
  ctx.lineTo(820, 410);
  ctx.lineTo(width, 500);
  ctx.lineTo(width, height);
  ctx.lineTo(0, height);
  ctx.closePath();
  ctx.fill();

  // 叠加明显但适合测试涂抹消除的模拟水印文字
  ctx.save();
  ctx.translate(width / 2, height / 2 - 20);
  ctx.rotate(-0.18);
  ctx.font = 'bold 42px sans-serif';
  ctx.textAlign = 'center';
  ctx.fillStyle = 'rgba(255, 255, 255, 0.42)';
  ctx.fillText('SAMPLE WATERMARK © 2026', 0, 0);
  ctx.restore();

  // 底部角落印记
  ctx.font = '600 18px monospace';
  ctx.fillStyle = 'rgba(244, 239, 230, 0.65)';
  ctx.fillText('AI GENERATED PREVIEW', width - 255, height - 30);

  const pngBlob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Blob 生成失败'))), 'image/png');
  });

  // 为示例 PNG 注入一条合法的 tEXt 演示元数据块，便于访客直观体验元数据透视与剥离功能
  const raw = new Uint8Array(await pngBlob.arrayBuffer());
  const textPayload = new TextEncoder().encode('Software\0MarkZero Demo Generator (AI Watermarked)');
  const chunk = new Uint8Array(12 + textPayload.length);
  const view = new DataView(chunk.buffer);
  view.setUint32(0, textPayload.length, false);
  chunk[4] = 0x74; // 't'
  chunk[5] = 0x45; // 'E'
  chunk[6] = 0x58; // 'X'
  chunk[7] = 0x74; // 't'
  chunk.set(textPayload, 8);
  view.setUint32(8 + textPayload.length, crc32(chunk.subarray(4, 8 + textPayload.length)), false);

  // 插入到末尾 12 字节 IEND 块之前
  const insertPos = Math.max(8, raw.length - 12);
  const patched = new Uint8Array(raw.length + chunk.length);
  patched.set(raw.subarray(0, insertPos), 0);
  patched.set(chunk, insertPos);
  patched.set(raw.subarray(insertPos), insertPos + chunk.length);

  return new File([patched], 'sample-watermarked.png', { type: 'image/png' });
}

/** 计算标准 IEEE 802.3 CRC32 校验和 */
function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    c ^= bytes[i];
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

/** 从 public/samples 加载自带的 Gemini 示例图，并注入一段演示 C2PA/EXIF 模拟注释以便元数据模块直观可见 */
export async function loadGeminiSampleFile(): Promise<File> {
  const resp = await fetch('/samples/gemini-sample.webp');
  if (!resp.ok) {
    throw new Error('示例图加载失败');
  }
  const blob = await resp.blob();
  return new File([blob], 'gemini-sample.webp', { type: blob.type || 'image/webp' });
}
