/**
 * ============================================================
 * 人像分割网页应用 - 后端 API 服务
 * ============================================================
 * 功能：
 *   1. 接收前端上传的图片
 *   2. 调用 remove.bg API 去除图片背景（人像分割）
 *   3. 生成带水印的小图预览（免费查看）
 *   4. 验证付费码后提供高清无水印原图下载
 *
 * 部署：Vercel Serverless Function
 * 本地运行：node api/index.js
 * ============================================================
 */

require('dotenv').config();

const express = require("express");
const cors = require("cors");
const multer = require("multer");
const sharp = require("sharp");
const path = require("path");
const crypto = require("crypto");

// ============================================================
// 配置项：从环境变量读取所有敏感信息
// ============================================================
const REMOVE_BG_API_KEY = process.env.REMOVE_BG_API_KEY || ""; // remove.bg 的 API 密钥
const PAYMENT_CODES = (process.env.PAYMENT_CODES || "TEST123,PHOTO2024,VIPCODE")
  .split(",")
  .map((code) => code.trim())
  .filter(Boolean); // 有效的付费验证码列表
const PORT = process.env.PORT || 3000; // 本地开发端口

// ============================================================
// Express 应用初始化
// ============================================================
const app = express();

// 启用 CORS，允许前端跨域请求（本地开发时前后端可能不同端口）
app.use(cors());

// 解析 JSON 请求体（用于付费码验证）
app.use(express.json());

// ============================================================
// 配置 multer：使用内存存储（适配 Vercel Serverless 无文件系统）
// 限制上传大小：10MB
// ============================================================
const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 10 * 1024 * 1024, // 10MB
  },
  fileFilter: (req, file, cb) => {
    // 仅允许常见图片格式
    const allowedTypes = [
      "image/jpeg",
      "image/png",
      "image/webp",
      "image/bmp",
      "image/tiff",
    ];
    if (allowedTypes.includes(file.mimetype)) {
      cb(null, true);
    } else {
      cb(new Error("不支持的图片格式，请上传 JPG、PNG、WebP、BMP 或 TIFF 图片"));
    }
  },
});

// ============================================================
// 会话存储（内存 Map，30 分钟自动过期）
// 生产环境应替换为 Redis 或对象存储（如 AWS S3）
// ============================================================
const sessions = new Map();
const SESSION_TTL = 30 * 60 * 1000; // 30 分钟

/**
 * 定期清理过期会话，每 5 分钟执行一次
 */
setInterval(() => {
  const now = Date.now();
  for (const [id, session] of sessions.entries()) {
    if (now - session.createdAt > SESSION_TTL) {
      sessions.delete(id);
      console.log(`[清理] 过期会话已删除: ${id}`);
    }
  }
}, 5 * 60 * 1000);

// ============================================================
// 工具函数：调用 remove.bg API 去除图片背景
// ============================================================
async function removeBackground(imageBuffer) {
  // 如果没有配置 API Key，返回友好提示
  if (!REMOVE_BG_API_KEY) {
    throw new Error(
      "未配置 REMOVE_BG_API_KEY 环境变量。请在 .env 文件或 Vercel 项目设置中配置 remove.bg API 密钥。"
    );
  }

  // 构造 FormData 发送给 remove.bg
  const formData = new FormData();
  formData.append("image_file", new Blob([imageBuffer]), "image.png");
  formData.append("size", "auto"); // 自动选择输出尺寸

  const response = await fetch("https://api.remove.bg/v1.0/removebg", {
    method: "POST",
    headers: {
      "X-Api-Key": REMOVE_BG_API_KEY,
    },
    body: formData,
  });

  if (!response.ok) {
    // 解析 remove.bg 的错误信息
    const errorData = await response.json().catch(() => ({}));
    const errorMessages = {
      402: "API 调用额度已用完，请升级 remove.bg 套餐或等待下月重置。",
      403: "API 密钥无效或未配置。",
      429: "请求过于频繁，请稍后再试。",
    };
    const tip =
      errorMessages[response.status] ||
      `remove.bg API 返回错误 (${response.status})`;
    throw new Error(`${tip} ${JSON.stringify(errorData)}`);
  }

  // 返回处理后的图片 Buffer（PNG 格式，透明背景）
  const arrayBuffer = await response.arrayBuffer();
  return Buffer.from(arrayBuffer);
}

// ============================================================
// 工具函数：生成带水印的预览图
// 参数：
//   imageBuffer - 原始图片 Buffer
//   maxSize     - 预览图最大边长（默认 600px）
// 返回：{ previewBuffer, width, height }
// ============================================================
async function createWatermarkedPreview(imageBuffer, maxSize = 600) {
  const metadata = await sharp(imageBuffer).metadata();
  const { width: originalWidth, height: originalHeight } = metadata;

  // 计算缩放比例，保持宽高比
  let previewWidth = originalWidth;
  let previewHeight = originalHeight;
  const longestSide = Math.max(originalWidth, originalHeight);

  if (longestSide > maxSize) {
    const ratio = maxSize / longestSide;
    previewWidth = Math.round(originalWidth * ratio);
    previewHeight = Math.round(originalHeight * ratio);
  }

  // 生成水印 SVG 图层（平铺文字水印）
  const watermarkSvg = generateWatermarkSvg(previewWidth, previewHeight);

  // 使用 sharp 缩放图片并叠加水印
  const previewBuffer = await sharp(imageBuffer)
    .resize(previewWidth, previewHeight, { fit: "inside" })
    .composite([
      {
        input: Buffer.from(watermarkSvg),
        top: 0,
        left: 0,
        blend: "over",
      },
    ])
    .png()
    .toBuffer();

  return { previewBuffer, width: previewWidth, height: previewHeight };
}

/**
 * 生成水印 SVG 字符串
 * 在整张图片上平铺 "预览版 PREVIEW" 文字，半透明白色
 */
function generateWatermarkSvg(width, height) {
  // 水印文字大小根据图片尺寸自适应
  const fontSize = Math.max(16, Math.min(Math.floor(width / 15), 40));

  return `
<svg width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <!-- 定义水印图案，平铺铺满整张图 -->
    <pattern id="watermark" x="0" y="0" width="${fontSize * 8}" height="${fontSize * 4}" patternUnits="userSpaceOnUse">
      <text
        x="${fontSize * 4}"
        y="${fontSize * 2}"
        text-anchor="middle"
        dominant-baseline="central"
        font-family="Arial, 'Microsoft YaHei', sans-serif"
        font-size="${fontSize}"
        font-weight="bold"
        fill="rgba(255, 255, 255, 0.45)"
        stroke="rgba(0, 0, 0, 0.2)"
        stroke-width="1"
        transform="rotate(-25, ${fontSize * 4}, ${fontSize * 2})"
      >预览版 PREVIEW</text>
    </pattern>
  </defs>
  <!-- 将水印图案覆盖整个画布 -->
  <rect width="${width}" height="${height}" fill="url(#watermark)"/>
</svg>`;
}

// ============================================================
// 工具函数：生成唯一会话 ID
// ============================================================
function generateSessionId() {
  return crypto.randomUUID();
}

// ============================================================
// API 路由 1：上传并处理图片
// POST /api/upload
// 接收：multipart/form-data，字段名 "photo"
// 返回：{ success, sessionId, previewUrl, message }
// ============================================================
app.post("/api/upload", upload.single("photo"), async (req, res) => {
  try {
    // ---- 校验文件是否存在 ----
    if (!req.file) {
      return res.status(400).json({
        success: false,
        message: "未收到图片文件，请选择一张照片上传。",
      });
    }

    const originalImage = req.file.buffer;

    // ---- 第 1 步：调用 remove.bg API 去除背景 ----
    console.log(`[上传] 收到图片: ${req.file.originalname}, 大小: ${(req.file.size / 1024).toFixed(1)} KB`);
    console.log("[上传] 正在调用 remove.bg API 去除背景...");

    let processedImage;
    try {
      processedImage = await removeBackground(originalImage);
      console.log(`[上传] 背景去除成功, 处理后大小: ${(processedImage.length / 1024).toFixed(1)} KB`);
    } catch (apiError) {
      console.error("[上传] remove.bg API 调用失败:", apiError.message);
      return res.status(500).json({
        success: false,
        message: `图片处理失败：${apiError.message}`,
      });
    }

    // ---- 第 2 步：生成带水印的预览小图 ----
    console.log("[上传] 正在生成水印预览图...");
    const { previewBuffer } = await createWatermarkedPreview(processedImage);
    console.log(`[上传] 预览图生成完成, 大小: ${(previewBuffer.length / 1024).toFixed(1)} KB`);

    // ---- 第 3 步：存入会话 ----
    const sessionId = generateSessionId();
    sessions.set(sessionId, {
      originalImage: processedImage,  // 高清无水印原图（Buffer）
      previewImage: previewBuffer,    // 带水印的预览图（Buffer）
      originalName: req.file.originalname, // 原始文件名
      createdAt: Date.now(),          // 创建时间（用于过期清理）
    });

    console.log(`[上传] 会话创建成功: ${sessionId}`);

    // ---- 返回结果 ----
    return res.json({
      success: true,
      sessionId: sessionId,
      previewUrl: `/api/preview/${sessionId}`,
      message: "图片处理完成！预览图为带水印的小图，输入付费码可下载高清原图。",
    });
  } catch (error) {
    console.error("[上传] 未知错误:", error);
    return res.status(500).json({
      success: false,
      message: `服务器内部错误：${error.message}`,
    });
  }
});

// ============================================================
// API 路由 2：获取预览图
// GET /api/preview/:sessionId
// 返回：image/png 图片（带水印）
// ============================================================
app.get("/api/preview/:sessionId", (req, res) => {
  const { sessionId } = req.params;
  const session = sessions.get(sessionId);

  // 会话不存在或已过期
  if (!session) {
    return res.status(404).json({
      success: false,
      message: "预览已过期或不存在，请重新上传图片。每个会话有效期为 30 分钟。",
    });
  }

  // 返回带水印的预览图
  res.setHeader("Content-Type", "image/png");
  res.setHeader("Cache-Control", "public, max-age=3600"); // 浏览器缓存 1 小时
  return res.send(session.previewImage);
});

// ============================================================
// API 路由 3：验证付费码并下载高清原图
// POST /api/download/:sessionId
// 请求体：{ code: "付费验证码" }
// 成功返回：image/png 高清无水印原图
// 失败返回：{ success: false, message: "错误描述" }
// ============================================================
app.post("/api/download/:sessionId", (req, res) => {
  const { sessionId } = req.params;
  const { code } = req.body; // 用户输入的付费码

  // ---- 第 1 步：校验付费码是否提供 ----
  if (!code || !code.trim()) {
    return res.status(400).json({
      success: false,
      message: "请输入付费验证码。",
    });
  }

  // ---- 第 2 步：校验付费码是否有效 ----
  const normalizedCode = code.trim().toUpperCase(); // 统一转大写比较
  if (!PAYMENT_CODES.includes(normalizedCode)) {
    console.log(`[下载] 无效的付费码尝试: ${normalizedCode}`);
    return res.status(403).json({
      success: false,
      message: "付费验证码无效，请检查后重试。如有疑问请联系客服。",
    });
  }

  // ---- 第 3 步：校验会话是否存在 ----
  const session = sessions.get(sessionId);
  if (!session) {
    return res.status(404).json({
      success: false,
      message: "会话已过期或不存在，请重新上传图片。每个会话有效期为 30 分钟。",
    });
  }

  // ---- 第 4 步：返回高清无水印原图 ----
  console.log(`[下载] 付费码验证通过 (${normalizedCode}), 返回高清原图: ${sessionId}`);

  const filename = session.originalName
    ? `processed_${session.originalName.replace(/\.[^.]+$/, ".png")}`
    : `processed_${sessionId}.png`;

  res.setHeader("Content-Type", "image/png");
  res.setHeader("Content-Disposition", `attachment; filename="${encodeURIComponent(filename)}"`);
  res.setHeader("Content-Length", session.originalImage.length);
  return res.send(session.originalImage);
});

// ============================================================
// API 路由 4：健康检查
// GET /api/health
// ============================================================
app.get("/api/health", (req, res) => {
  res.json({
    status: "ok",
    uptime: process.uptime(),
    activeSessions: sessions.size,
    apiKeyConfigured: !!REMOVE_BG_API_KEY,
  });
});

// ============================================================
// 静态文件服务：托管前端页面（public 目录）
// Vercel 上由 @vercel/static 处理，本地开发时由 Express 托管
// ============================================================
app.use(express.static(path.join(__dirname, "..", "public")));

// ============================================================
// 全局错误处理中间件
// ============================================================
app.use((err, req, res, next) => {
  // multer 文件大小超限错误
  if (err.code === "LIMIT_FILE_SIZE") {
    return res.status(413).json({
      success: false,
      message: "图片文件过大，请上传小于 10MB 的图片。",
    });
  }

  // multer 文件类型错误
  if (err.message && err.message.includes("不支持的图片格式")) {
    return res.status(400).json({
      success: false,
      message: err.message,
    });
  }

  console.error("[全局错误]", err);
  return res.status(500).json({
    success: false,
    message: "服务器内部错误，请稍后重试。",
  });
});

// ============================================================
// 启动服务（仅本地开发使用，Vercel 部署时忽略）
// ============================================================
if (process.env.NODE_ENV !== "production") {
  app.listen(PORT, () => {
    console.log("");
    console.log("╔══════════════════════════════════════════════════════╗");
    console.log("║        📷  人像分割网页应用 - 开发服务器已启动        ║");
    console.log(`║        本地地址: http://localhost:${PORT}                  ║`);
    console.log("║                                                      ║");
    console.log(`║        API 密钥已配置: ${!!REMOVE_BG_API_KEY ? "✅ 是" : "❌ 否（请设置 REMOVE_BG_API_KEY）"}                            ║`);
    console.log(`║        有效付费码: ${PAYMENT_CODES.join(", ")}                        ║`);
    console.log("╚══════════════════════════════════════════════════════╝");
    console.log("");
  });
}

// ============================================================
// 导出给 Vercel Serverless 使用
// ============================================================
module.exports = app;
