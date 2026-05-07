/**
 * ============================================================
 * 人像分割网页应用 - 前端交互逻辑
 * ============================================================
 * 功能：
 *   1. 点击/拖拽上传照片，本地即时预览
 *   2. 上传到后端调用 AI 去除背景
 *   3. 展示带水印的预览图
 *   4. 输入付费码下载高清无水印原图
 * ============================================================
 */

// ============================================================
// DOM 元素引用（集中管理所有 DOM 查询）
// ============================================================
const dom = {
  // 上传区
  uploadSection: document.getElementById("uploadSection"),
  uploadArea: document.getElementById("uploadArea"),
  fileInput: document.getElementById("fileInput"),

  // 本地预览
  localPreview: document.getElementById("localPreview"),
  localPreviewImg: document.getElementById("localPreviewImg"),
  reSelectBtn: document.getElementById("reSelectBtn"),
  processBtn: document.getElementById("processBtn"),

  // 处理中
  processingSection: document.getElementById("processingSection"),

  // 结果展示
  resultSection: document.getElementById("resultSection"),
  resultImg: document.getElementById("resultImg"),

  // 下载
  codeInput: document.getElementById("codeInput"),
  downloadBtn: document.getElementById("downloadBtn"),
  messageBox: document.getElementById("messageBox"),

  // 错误
  errorSection: document.getElementById("errorSection"),
  errorText: document.getElementById("errorText"),

  // 重新开始按钮（结果页 & 错误页各一个）
  restartBtn: document.getElementById("restartBtn"),
  retryBtn: document.getElementById("retryBtn"),
};

// ============================================================
// 状态管理
// ============================================================
let currentSessionId = null;  // 当前会话 ID（后端返回）
let selectedFile = null;      // 当前选中的文件对象

// ============================================================
// 页面切换工具函数
// ============================================================

/** 隐藏所有卡片区域 */
function hideAllSections() {
  dom.uploadSection.style.display = "";
  dom.localPreview.style.display = "none";
  dom.processingSection.style.display = "none";
  dom.resultSection.style.display = "none";
  dom.errorSection.style.display = "none";
  dom.messageBox.style.display = "none";
  dom.messageBox.className = "message";
}

/** 显示处理中状态 */
function showProcessing() {
  hideAllSections();
  dom.uploadSection.style.display = "none";
  dom.processingSection.style.display = "";
}

/** 显示结果区域 */
function showResult(sessionId) {
  hideAllSections();
  currentSessionId = sessionId;
  dom.uploadSection.style.display = "none";
  dom.resultSection.style.display = "";
  // 加载预览图
  dom.resultImg.src = `/api/preview/${sessionId}`;
  // 清空之前的输入和消息
  dom.codeInput.value = "";
  hideMessage();
}

/** 显示错误信息 */
function showError(message) {
  hideAllSections();
  dom.uploadSection.style.display = "none";
  dom.errorSection.style.display = "";
  dom.errorText.textContent = message;
}

/** 显示提示消息 */
function showMessage(text, type) {
  dom.messageBox.style.display = "";
  dom.messageBox.className = `message ${type}`;
  dom.messageBox.textContent = text;
}

/** 隐藏提示消息 */
function hideMessage() {
  dom.messageBox.style.display = "none";
  dom.messageBox.textContent = "";
}

/** 重置到初始上传状态 */
function resetToUpload() {
  hideAllSections();
  currentSessionId = null;
  selectedFile = null;
  dom.fileInput.value = "";
  dom.localPreview.style.display = "none";
  dom.uploadSection.style.display = "";
  dom.uploadArea.style.display = "";
  dom.codeInput.value = "";
}

// ============================================================
// 文件选择与本地预览
// ============================================================

/**
 * 处理用户选择的文件
 * @param {File} file - 用户选择的图片文件
 */
function handleFileSelect(file) {
  // 校验文件类型
  const allowedTypes = ["image/jpeg", "image/png", "image/webp", "image/bmp", "image/tiff"];
  if (!allowedTypes.includes(file.type)) {
    alert("不支持的图片格式，请选择 JPG、PNG、WebP、BMP 或 TIFF 图片。");
    return;
  }

  // 校验文件大小（10MB）
  if (file.size > 10 * 1024 * 1024) {
    alert("图片文件过大，请选择小于 10MB 的图片。");
    return;
  }

  selectedFile = file;

  // 使用 FileReader 读取文件并生成本地预览
  const reader = new FileReader();
  reader.onload = (e) => {
    dom.localPreviewImg.src = e.target.result;
    // 切换显示：隐藏上传区，显示预览
    dom.uploadArea.style.display = "none";
    dom.localPreview.style.display = "";
  };
  reader.readAsDataURL(file);
}

// ---- 事件监听：点击上传区触发文件选择 ----
dom.uploadArea.addEventListener("click", () => {
  dom.fileInput.click();
});

// ---- 事件监听：文件选择框变化 ----
dom.fileInput.addEventListener("change", (e) => {
  const file = e.target.files[0];
  if (file) {
    handleFileSelect(file);
  }
});

// ---- 事件监听：拖拽上传 ----
dom.uploadArea.addEventListener("dragover", (e) => {
  e.preventDefault();
  dom.uploadArea.classList.add("drag-over");
});

dom.uploadArea.addEventListener("dragleave", () => {
  dom.uploadArea.classList.remove("drag-over");
});

dom.uploadArea.addEventListener("drop", (e) => {
  e.preventDefault();
  dom.uploadArea.classList.remove("drag-over");
  const file = e.dataTransfer.files[0];
  if (file) {
    handleFileSelect(file);
  }
});

// ---- 事件监听：重新选择按钮 ----
dom.reSelectBtn.addEventListener("click", () => {
  // 回到上传区初始状态
  dom.uploadArea.style.display = "";
  dom.localPreview.style.display = "none";
  dom.fileInput.value = "";
  selectedFile = null;
});

// ============================================================
// 上传并处理图片
// ============================================================

/**
 * 上传图片到后端进行处理
 * 调用 POST /api/upload，发送 multipart/form-data
 */
async function uploadAndProcess() {
  if (!selectedFile) {
    alert("请先选择一张照片。");
    return;
  }

  // ---- 显示处理中状态 ----
  showProcessing();
  setProcessLoading(true);

  try {
    // 构造 FormData
    const formData = new FormData();
    formData.append("photo", selectedFile);

    // 发送请求到后端
    const response = await fetch("/api/upload", {
      method: "POST",
      body: formData,
      // 注意：不要设置 Content-Type 头，让浏览器自动设置含 boundary 的 multipart/form-data
    });

    const data = await response.json();

    if (!data.success) {
      // 后端返回的业务错误
      throw new Error(data.message || "图片处理失败，请稍后重试。");
    }

    // ---- 处理成功，显示结果 ----
    showResult(data.sessionId);
  } catch (error) {
    console.error("[上传] 错误:", error);
    showError(error.message || "网络异常，请检查网络连接后重试。");
  } finally {
    setProcessLoading(false);
  }
}

/**
 * 控制"开始处理"按钮的加载状态
 * @param {boolean} loading - 是否加载中
 */
function setProcessLoading(loading) {
  const btnText = dom.processBtn.querySelector(".btn-text");
  const btnSpinner = dom.processBtn.querySelector(".btn-spinner");

  if (loading) {
    dom.processBtn.disabled = true;
    btnText.style.display = "none";
    btnSpinner.style.display = "";
  } else {
    dom.processBtn.disabled = false;
    btnText.style.display = "";
    btnSpinner.style.display = "none";
  }
}

// ---- 事件监听：开始处理按钮 ----
dom.processBtn.addEventListener("click", uploadAndProcess);

// ============================================================
// 验证付费码并下载高清原图
// ============================================================

/**
 * 验证付费码并触发浏览器下载高清原图
 * 调用 POST /api/download/:sessionId，请求体 { code: "..." }
 */
async function downloadHD() {
  const code = dom.codeInput.value;

  // 前端初步校验
  if (!code.trim()) {
    showMessage("请输入付费验证码。", "error");
    dom.codeInput.focus();
    return;
  }

  if (!currentSessionId) {
    showMessage("会话已过期，请重新上传图片。", "error");
    return;
  }

  // 隐藏之前的消息
  hideMessage();
  setDownloadLoading(true);

  try {
    const response = await fetch(`/api/download/${currentSessionId}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ code: code.trim() }),
    });

    // 如果返回的是图片（验证通过），Content-Type 为 image/png
    const contentType = response.headers.get("Content-Type");

    if (contentType && contentType.includes("image/png")) {
      // ---- 验证通过，触发浏览器下载 ----
      const blob = await response.blob();

      // 从 Content-Disposition 头解析文件名，或使用默认名
      const disposition = response.headers.get("Content-Disposition");
      let filename = "processed_photo.png";
      if (disposition) {
        const match = disposition.match(/filename\*=UTF-8''(.+)/);
        if (match) {
          filename = decodeURIComponent(match[1]);
        }
      }

      // 创建临时下载链接并自动点击
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);

      showMessage("下载成功！感谢您的使用。", "success");
    } else {
      // ---- 验证失败，显示错误信息 ----
      const data = await response.json();
      showMessage(data.message || "付费码验证失败，请重试。", "error");
    }
  } catch (error) {
    console.error("[下载] 错误:", error);
    showMessage("网络异常，请检查网络连接后重试。", "error");
  } finally {
    setDownloadLoading(false);
  }
}

/**
 * 控制"下载"按钮的加载状态
 * @param {boolean} loading - 是否加载中
 */
function setDownloadLoading(loading) {
  const btnText = dom.downloadBtn.querySelector(".btn-text");
  dom.downloadBtn.disabled = loading;
  btnText.textContent = loading ? "验证中..." : "下载高清原图";
}

// ---- 事件监听：下载按钮 ----
dom.downloadBtn.addEventListener("click", downloadHD);

// ---- 事件监听：回车键触发下载 ----
dom.codeInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter") {
    e.preventDefault();
    downloadHD();
  }
});

// ---- 事件监听：输入付费码时隐藏错误提示 ----
dom.codeInput.addEventListener("input", () => {
  hideMessage();
});

// ============================================================
// 重新开始按钮
// ============================================================

// ---- 事件监听：结果页的"重新上传"按钮 ----
dom.restartBtn.addEventListener("click", resetToUpload);

// ---- 事件监听：错误页的"重新上传"按钮 ----
dom.retryBtn.addEventListener("click", resetToUpload);

// ============================================================
// 初始化：页面加载完成后的设置
// ============================================================
console.log("📷 人像分割应用已就绪");
console.log("   点击上传区选择照片 → 预览 → 开始处理 → 查看水印预览 → 输入付费码下载");
