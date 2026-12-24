export const MAX_ATTACHMENTS = 5;
export const MAX_IMAGE_BYTES = 10 * 1024 * 1024; // 10 MB
export const MAX_PDF_BYTES = 10 * 1024 * 1024; // 10 MB
export const MAX_TEXT_BYTES = 1 * 1024 * 1024; // 1 MB
export const MAX_TOTAL_BYTES = 15 * 1024 * 1024; // 15 MB

export const ACCEPTED_FILE_EXTENSIONS =
  ".png,.jpg,.jpeg,.webp,.pdf,.txt,.md,.csv,.json";

const EXTENSION_TO_MIME = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  pdf: "application/pdf",
  txt: "text/plain",
  md: "text/markdown",
  csv: "text/csv",
  json: "application/json",
};

const IMAGE_MIMES = new Set(["image/png", "image/jpeg", "image/webp"]);
const PDF_MIMES = new Set(["application/pdf"]);
const TEXT_MIMES = new Set([
  "text/plain",
  "text/markdown",
  "text/csv",
  "application/json",
]);

export function resolveMimeType(file) {
  const rawMime = (file?.type || "").trim().toLowerCase();
  if (rawMime === "image/jpg" || rawMime === "image/pjpeg") return "image/jpeg";
  if (rawMime === "image/x-png") return "image/png";
  if (IMAGE_MIMES.has(rawMime) || PDF_MIMES.has(rawMime) || TEXT_MIMES.has(rawMime)) {
    return rawMime;
  }

  const name = file?.name || "";
  const dotIndex = name.lastIndexOf(".");
  if (dotIndex !== -1) {
    const ext = name.slice(dotIndex + 1).toLowerCase();
    return EXTENSION_TO_MIME[ext] || "";
  }
  return "";
}

export function getAttachmentKind(mimeType) {
  if (IMAGE_MIMES.has(mimeType)) return "image";
  if (PDF_MIMES.has(mimeType)) return "pdf";
  if (TEXT_MIMES.has(mimeType)) return "text";
  return "";
}

export function getTypeLabel(mimeType) {
  if (mimeType === "image/png") return "PNG";
  if (mimeType === "image/jpeg") return "JPEG";
  if (mimeType === "image/webp") return "WEBP";
  if (mimeType === "application/pdf") return "PDF";
  if (mimeType === "text/plain") return "TXT";
  if (mimeType === "text/markdown") return "MD";
  if (mimeType === "text/csv") return "CSV";
  if (mimeType === "application/json") return "JSON";
  return "FILE";
}

export function formatFileSize(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function readAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error(`Failed to read "${file.name}".`));
    reader.readAsDataURL(file);
  });
}

function extractBase64FromDataUrl(dataUrl) {
  const commaIndex = dataUrl.indexOf(",");
  return commaIndex === -1 ? "" : dataUrl.slice(commaIndex + 1);
}

export function validateAttachmentFile(file, existingAttachments = []) {
  if (!file) {
    return { valid: false, error: "Invalid file selected." };
  }

  if (existingAttachments.length >= MAX_ATTACHMENTS) {
    return {
      valid: false,
      error: `You can attach up to ${MAX_ATTACHMENTS} files per message.`,
    };
  }

  const mimeType = resolveMimeType(file);
  const kind = getAttachmentKind(mimeType);
  if (!kind) {
    return {
      valid: false,
      error: `"${file.name}" is not supported. Allowed formats: PNG, JPG, JPEG, WEBP, PDF, TXT, MD, CSV, JSON.`,
    };
  }

  if (!file.size || file.size === 0) {
    return {
      valid: false,
      error: `"${file.name}" is empty and cannot be attached.`,
    };
  }

  const maxBytes =
    kind === "image"
      ? MAX_IMAGE_BYTES
      : kind === "pdf"
        ? MAX_PDF_BYTES
        : MAX_TEXT_BYTES;
  if (file.size > maxBytes) {
    const maxMb = Math.round(maxBytes / (1024 * 1024));
    return {
      valid: false,
      error: `"${file.name}" (${formatFileSize(file.size)}) exceeds the ${maxMb} MB limit for ${getTypeLabel(mimeType)} files.`,
    };
  }

  const currentTotal = existingAttachments.reduce(
    (sum, item) => sum + (item.size || 0),
    0
  );
  if (currentTotal + file.size > MAX_TOTAL_BYTES) {
    const maxTotalMb = Math.round(MAX_TOTAL_BYTES / (1024 * 1024));
    return {
      valid: false,
      error: `Adding "${file.name}" exceeds the ${maxTotalMb} MB combined limit per message.`,
    };
  }

  return { valid: true, mimeType, kind };
}

export async function processAttachmentFile(file, mimeType, kind) {
  const id = `att-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

  if (kind === "text") {
    const textContent = await file.text();
    if (textContent.includes("\0")) {
      throw new Error(
        `"${file.name}" appears to be a binary file and cannot be read as text.`
      );
    }
    if (!textContent.trim()) {
      throw new Error(`"${file.name}" does not contain any readable text.`);
    }

    return {
      id,
      name: file.name,
      mimeType,
      size: file.size,
      kind,
      typeLabel: getTypeLabel(mimeType),
      textContent,
    };
  }

  const dataUrl = await readAsDataUrl(file);
  const dataBase64 = extractBase64FromDataUrl(dataUrl);
  if (!dataBase64) {
    throw new Error(`Failed to encode "${file.name}".`);
  }

  return {
    id,
    name: file.name,
    mimeType,
    size: file.size,
    kind,
    typeLabel: getTypeLabel(mimeType),
    previewUrl: kind === "image" ? dataUrl : null,
    dataBase64,
  };
}

export function serializeAttachmentsForApi(attachments) {
  if (!Array.isArray(attachments) || attachments.length === 0) {
    return undefined;
  }
  return attachments.map((att) =>
    att.kind === "text"
      ? {
          name: att.name,
          mimeType: att.mimeType,
          size: att.size,
          textContent: att.textContent,
        }
      : {
          name: att.name,
          mimeType: att.mimeType,
          size: att.size,
          dataBase64: att.dataBase64,
        }
  );
}
