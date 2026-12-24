import https from "node:https";

const DEFAULT_MODEL = "gemini-3.5-flash-lite";
const MAX_BODY_BYTES = 25 * 1024 * 1024; // 25 MB JSON payload (covers base64 expansion)
const MAX_ATTACHMENTS = 5;
const MAX_IMAGE_BYTES = 10 * 1024 * 1024; // 10 MB per image
const MAX_PDF_BYTES = 10 * 1024 * 1024; // 10 MB per PDF
const MAX_TEXT_BYTES = 1 * 1024 * 1024; // 1 MB per text file
const MAX_TOTAL_RAW_BYTES = 15 * 1024 * 1024; // 15 MB combined raw bytes per request
const REQUEST_TIMEOUT_MS = 90000; // 90s for larger image/PDF uploads
const MODEL_NAME_PATTERN = /^[a-zA-Z0-9._-]+$/;
const BASE64_PATTERN = /^[A-Za-z0-9+/]*={0,2}$/;

const IMAGE_MIME_TYPES = new Set(["image/png", "image/jpeg", "image/webp"]);
const PDF_MIME_TYPES = new Set(["application/pdf"]);
const TEXT_MIME_TYPES = new Set([
  "text/plain",
  "text/markdown",
  "text/csv",
  "application/json",
]);

const RETRYABLE_NETWORK_CODES = new Set([
  "ECONNRESET",
  "ETIMEDOUT",
  "EPIPE",
  "ENETRESET",
  "EAI_AGAIN",
  "ECONNABORTED",
  "UND_ERR_CONNECT_TIMEOUT",
  "UND_ERR_SOCKET",
]);

function normalizeMimeType(rawMime) {
  const cleaned = typeof rawMime === "string" ? rawMime.trim().toLowerCase() : "";
  if (cleaned === "image/jpg" || cleaned === "image/pjpeg") return "image/jpeg";
  if (cleaned === "image/x-png") return "image/png";
  return cleaned;
}

function sendJson(res, statusCode, payload) {
  if (res.writableEnded) return;
  res.statusCode = statusCode;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.end(JSON.stringify(payload));
}

function scrubSecret(message, secret) {
  if (typeof message !== "string") return "";
  if (!secret) return message;
  return message.split(secret).join("[REDACTED]");
}

function sanitizeFileName(name) {
  if (typeof name !== "string") return "attachment";
  const cleaned = name
    .replace(/[/\\]/g, "_")
    .replace(/[\r\n\t\0]/g, "")
    .trim();
  return cleaned.slice(0, 120) || "attachment";
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let totalBytes = 0;

    req.on("data", (chunk) => {
      totalBytes += chunk.length;
      if (totalBytes > MAX_BODY_BYTES) {
        const err = new Error(
          "Request payload is too large. Please attach smaller files (max 15 MB total)."
        );
        err.statusCode = 413;
        reject(err);
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });

    req.on("end", () => {
      if (chunks.length === 0) {
        const err = new Error("Request body is empty.");
        err.statusCode = 400;
        reject(err);
        return;
      }
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      } catch {
        const err = new Error("Invalid JSON request body.");
        err.statusCode = 400;
        reject(err);
      }
    });

    req.on("error", () => {
      const err = new Error("Failed to read request body.");
      err.statusCode = 400;
      reject(err);
    });
  });
}

function hasValidMagicBytes(buffer, mimeType) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 4) return false;

  if (mimeType === "image/png") {
    return (
      buffer.length >= 8 &&
      buffer[0] === 0x89 &&
      buffer[1] === 0x50 &&
      buffer[2] === 0x4e &&
      buffer[3] === 0x47 &&
      buffer[4] === 0x0d &&
      buffer[5] === 0x0a &&
      buffer[6] === 0x1a &&
      buffer[7] === 0x0a
    );
  }

  if (mimeType === "image/jpeg") {
    return buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  }

  if (mimeType === "image/webp") {
    return (
      buffer.length >= 12 &&
      buffer.subarray(0, 4).toString("ascii") === "RIFF" &&
      buffer.subarray(8, 12).toString("ascii") === "WEBP"
    );
  }

  if (mimeType === "application/pdf") {
    // Allow optional leading whitespace/BOM before %PDF-
    const head = buffer.subarray(0, Math.min(buffer.length, 1024)).toString("latin1");
    return head.includes("%PDF-");
  }

  return false;
}

function decodeBase64Strict(data) {
  if (typeof data !== "string") return null;
  let cleaned = data.trim();
  // Defensive: strip accidental data URL prefix if a caller ever passes one
  const dataUrlPrefixMatch = cleaned.match(/^data:[^;,]+;base64,/i);
  if (dataUrlPrefixMatch) {
    cleaned = cleaned.slice(dataUrlPrefixMatch[0].length);
  }
  cleaned = cleaned.replace(/\s+/g, "");
  if (!cleaned || cleaned.length % 4 !== 0 || !BASE64_PATTERN.test(cleaned)) {
    return null;
  }
  const buffer = Buffer.from(cleaned, "base64");
  if (buffer.length === 0) return null;
  return { buffer, cleaned };
}

function formatTextAttachmentPart(name, mimeType, textContent) {
  return {
    text: `Attached file: "${name}" (${mimeType})\n---\n${textContent}\n---`,
  };
}

function validateAndConvertAttachments(attachments, runningTotal) {
  if (attachments === undefined || attachments === null) {
    return { parts: [], totalBytes: runningTotal };
  }

  if (!Array.isArray(attachments)) {
    const err = new Error("Invalid attachments format: expected an array.");
    err.statusCode = 400;
    throw err;
  }

  if (attachments.length > MAX_ATTACHMENTS) {
    const err = new Error(
      `Too many attachments. You can attach up to ${MAX_ATTACHMENTS} files per message.`
    );
    err.statusCode = 400;
    throw err;
  }

  const parts = [];
  let totalBytes = runningTotal;

  for (const item of attachments) {
    if (!item || typeof item !== "object") {
      const err = new Error("Invalid attachment entry.");
      err.statusCode = 400;
      throw err;
    }

    const name = sanitizeFileName(item.name);
    const mimeType = normalizeMimeType(item.mimeType);

    if (IMAGE_MIME_TYPES.has(mimeType) || PDF_MIME_TYPES.has(mimeType)) {
      const decoded = decodeBase64Strict(item.dataBase64);
      if (!decoded) {
        const err = new Error(
          `Attachment "${name}" is empty or contains invalid Base64 file data.`
        );
        err.statusCode = 400;
        throw err;
      }

      const maxForType = IMAGE_MIME_TYPES.has(mimeType)
        ? MAX_IMAGE_BYTES
        : MAX_PDF_BYTES;
      if (decoded.buffer.length > maxForType) {
        const maxMb = Math.round(maxForType / (1024 * 1024));
        const err = new Error(
          `Attachment "${name}" exceeds the ${maxMb} MB limit.`
        );
        err.statusCode = 413;
        throw err;
      }

      totalBytes += decoded.buffer.length;
      if (totalBytes > MAX_TOTAL_RAW_BYTES) {
        const maxTotalMb = Math.round(MAX_TOTAL_RAW_BYTES / (1024 * 1024));
        const err = new Error(
          `Combined attachment size exceeds the ${maxTotalMb} MB limit per request.`
        );
        err.statusCode = 413;
        throw err;
      }

      if (!hasValidMagicBytes(decoded.buffer, mimeType)) {
        const err = new Error(
          `Attachment "${name}" content does not match its declared type (${mimeType}).`
        );
        err.statusCode = 400;
        throw err;
      }

      parts.push({
        inline_data: {
          mime_type: mimeType,
          data: decoded.cleaned,
        },
      });
      continue;
    }

    if (TEXT_MIME_TYPES.has(mimeType)) {
      if (typeof item.textContent !== "string") {
        const err = new Error(`Text attachment "${name}" is missing content.`);
        err.statusCode = 400;
        throw err;
      }

      if (item.textContent.includes("\0")) {
        const err = new Error(
          `Text attachment "${name}" appears to contain binary data.`
        );
        err.statusCode = 400;
        throw err;
      }

      const byteLength = Buffer.byteLength(item.textContent, "utf8");
      if (byteLength === 0 || !item.textContent.trim()) {
        const err = new Error(`Text attachment "${name}" is empty.`);
        err.statusCode = 400;
        throw err;
      }

      if (byteLength > MAX_TEXT_BYTES) {
        const maxMb = Math.round(MAX_TEXT_BYTES / (1024 * 1024));
        const err = new Error(
          `Text attachment "${name}" exceeds the ${maxMb} MB limit.`
        );
        err.statusCode = 413;
        throw err;
      }

      totalBytes += byteLength;
      if (totalBytes > MAX_TOTAL_RAW_BYTES) {
        const maxTotalMb = Math.round(MAX_TOTAL_RAW_BYTES / (1024 * 1024));
        const err = new Error(
          `Combined attachment size exceeds the ${maxTotalMb} MB limit per request.`
        );
        err.statusCode = 413;
        throw err;
      }

      parts.push(formatTextAttachmentPart(name, mimeType, item.textContent));
      continue;
    }

    const err = new Error(
      `Unsupported file type for "${name}". Allowed formats: PNG, JPG, JPEG, WEBP, PDF, TXT, MD, CSV, JSON.`
    );
    err.statusCode = 400;
    throw err;
  }

  return { parts, totalBytes };
}

function validateContents(contents) {
  if (!Array.isArray(contents) || contents.length === 0) {
    const err = new Error(
      "Invalid request: contents must be a non-empty array of messages."
    );
    err.statusCode = 400;
    throw err;
  }

  const normalized = [];
  let totalInlineBytes = 0;

  for (const entry of contents) {
    if (!entry || typeof entry !== "object") {
      const err = new Error("Invalid message entry in contents.");
      err.statusCode = 400;
      throw err;
    }

    const role = entry.role === "model" ? "model" : "user";
    if (!Array.isArray(entry.parts) || entry.parts.length === 0) {
      const err = new Error("Each message must contain at least one part.");
      err.statusCode = 400;
      throw err;
    }

    const parts = [];
    for (const part of entry.parts) {
      if (!part || typeof part !== "object") {
        const err = new Error("Invalid part in message contents.");
        err.statusCode = 400;
        throw err;
      }

      if (typeof part.text === "string") {
        const text = part.text.trim();
        if (!text) continue;
        parts.push({ text });
        continue;
      }

      const inlineObj = part.inline_data || part.inlineData;
      if (inlineObj && typeof inlineObj === "object") {
        const mimeType = normalizeMimeType(
          inlineObj.mime_type || inlineObj.mimeType
        );

        if (!IMAGE_MIME_TYPES.has(mimeType) && !PDF_MIME_TYPES.has(mimeType)) {
          const err = new Error(`Unsupported inline media type: ${mimeType}.`);
          err.statusCode = 400;
          throw err;
        }

        const decoded = decodeBase64Strict(inlineObj.data);
        if (!decoded) {
          const err = new Error("Invalid or empty inline media data.");
          err.statusCode = 400;
          throw err;
        }

        const maxForType = IMAGE_MIME_TYPES.has(mimeType)
          ? MAX_IMAGE_BYTES
          : MAX_PDF_BYTES;
        if (decoded.buffer.length > maxForType) {
          const err = new Error("Inline attachment exceeds size limit.");
          err.statusCode = 413;
          throw err;
        }

        if (!hasValidMagicBytes(decoded.buffer, mimeType)) {
          const err = new Error(
            `Inline attachment content does not match declared type (${mimeType}).`
          );
          err.statusCode = 400;
          throw err;
        }

        totalInlineBytes += decoded.buffer.length;
        if (totalInlineBytes > MAX_TOTAL_RAW_BYTES) {
          const err = new Error(
            "Combined attachment size exceeds the 15 MB limit per request."
          );
          err.statusCode = 413;
          throw err;
        }

        parts.push({
          inline_data: {
            mime_type: mimeType,
            data: decoded.cleaned,
          },
        });
        continue;
      }

      const err = new Error("Unsupported part type in message contents.");
      err.statusCode = 400;
      throw err;
    }

    if (parts.length === 0) {
      const err = new Error("Each message must contain non-empty content.");
      err.statusCode = 400;
      throw err;
    }

    normalized.push({ role, parts });
  }

  return { contents: normalized, totalBytes: totalInlineBytes };
}

function mapUpstreamError(status, apiMessage, model, apiKey) {
  const safeMessage = scrubSecret(apiMessage, apiKey);

  if (status === 401 || status === 403) {
    return `Gemini API authentication/permission error (${status}). Verify your GEMINI_API_KEY and ensure the Generative Language API is enabled for your project.${safeMessage ? ` Details: ${safeMessage}` : ""}`;
  }
  if (status === 404) {
    return `Gemini model "${model}" was not found or is no longer available. Check GEMINI_MODEL in your .env file.${safeMessage ? ` Details: ${safeMessage}` : ""}`;
  }
  if (status === 429) {
    return `Gemini API rate limit or quota exceeded (429). Please wait a moment and try again.${safeMessage ? ` Details: ${safeMessage}` : ""}`;
  }
  if (status === 413) {
    return `The uploaded file payload is too large for the Gemini API (413). Try a smaller image or PDF.${safeMessage ? ` Details: ${safeMessage}` : ""}`;
  }
  return safeMessage || `Gemini API request failed with status ${status}.`;
}

function postJsonHttps(urlString, bodyString, headers, timeoutMs, family = 4) {
  const target = new URL(urlString);
  const bodyBuffer = Buffer.from(bodyString, "utf8");

  return new Promise((resolve, reject) => {
    const req = https.request(
      {
        protocol: target.protocol,
        hostname: target.hostname,
        port: target.port || 443,
        path: `${target.pathname}${target.search}`,
        method: "POST",
        family,
        headers: {
          ...headers,
          "Content-Length": bodyBuffer.length,
        },
      },
      (res) => {
        const chunks = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () => {
          resolve({
            status: res.statusCode || 502,
            rawText: Buffer.concat(chunks).toString("utf8"),
          });
        });
        res.on("error", reject);
      }
    );

    req.setTimeout(timeoutMs, () => {
      const err = new Error("Gemini API request timed out.");
      err.code = "ETIMEDOUT";
      err.name = "TimeoutError";
      req.destroy(err);
    });

    req.on("error", reject);
    req.end(bodyBuffer);
  });
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function sendToGeminiWithRetry(endpoint, bodyString, apiKey) {
  const headers = {
    "Content-Type": "application/json",
    "x-goog-api-key": apiKey,
    Accept: "application/json",
  };

  // Prefer IPv4 first to avoid broken IPv6 DNS timeouts on dual-stack hosts;
  // fall back to system default only if IPv4 is unreachable.
  const attempts = [
    { family: 4, backoffMs: 0 },
    { family: 4, backoffMs: 600 },
  ];

  let lastErr;
  for (let i = 0; i < attempts.length; i += 1) {
    const { family, backoffMs } = attempts[i];
    if (backoffMs > 0) {
      await delay(backoffMs);
    }

    try {
      return await postJsonHttps(
        endpoint,
        bodyString,
        headers,
        REQUEST_TIMEOUT_MS,
        family
      );
    } catch (err) {
      lastErr = err;
      const code = err?.code || err?.cause?.code || "";

      if (code === "ENETUNREACH" || code === "EADDRNOTAVAIL") {
        // Retry immediately using dual-stack system resolution
        try {
          return await postJsonHttps(
            endpoint,
            bodyString,
            headers,
            REQUEST_TIMEOUT_MS,
            0
          );
        } catch (fallbackErr) {
          lastErr = fallbackErr;
        }
      }

      if (err?.name === "TimeoutError" && i === attempts.length - 1) {
        throw err;
      }

      if (!RETRYABLE_NETWORK_CODES.has(code) && err?.name !== "TimeoutError") {
        throw err;
      }
    }
  }

  throw lastErr;
}

function describeNetworkError(err, apiKey) {
  const code = err?.code || err?.cause?.code || "";
  const safeMsg = scrubSecret(err?.message || "", apiKey);

  if (err?.name === "TimeoutError" || code === "ETIMEDOUT" || code === "UND_ERR_CONNECT_TIMEOUT") {
    return {
      status: 504,
      message:
        "Connection to the Gemini API timed out while uploading/processing your request. Please try again or use a smaller file.",
    };
  }
  if (code === "ENOTFOUND" || code === "EAI_AGAIN") {
    return {
      status: 502,
      message:
        "Could not resolve the Gemini API hostname (generativelanguage.googleapis.com). Check DNS or internet connectivity.",
    };
  }
  if (code === "ECONNRESET" || code === "EPIPE" || code === "UND_ERR_SOCKET") {
    return {
      status: 502,
      message:
        "The connection to the Gemini API was reset during upload. Please retry or use a smaller file.",
    };
  }
  if (code.startsWith("CERT_") || code === "UNABLE_TO_VERIFY_LEAF_SIGNATURE") {
    return {
      status: 502,
      message:
        "TLS/SSL certificate verification failed while connecting to the Gemini API.",
    };
  }

  return {
    status: 502,
    message: `Could not reach the Gemini API${code ? ` (${code})` : ""}. ${safeMsg || "Check your network connection and try again."}`.trim(),
  };
}

export async function handleGeminiChat(req, res, env = process.env) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return sendJson(res, 405, { error: "Method not allowed. Use POST." });
  }

  const apiKey = (env.GEMINI_API_KEY || "").trim();
  if (!apiKey) {
    return sendJson(res, 500, {
      error:
        "Server is missing GEMINI_API_KEY. Add GEMINI_API_KEY to your .env file and restart the server.",
    });
  }

  const requestedModel = (env.GEMINI_MODEL || DEFAULT_MODEL).trim();
  const model = MODEL_NAME_PATTERN.test(requestedModel)
    ? requestedModel
    : DEFAULT_MODEL;

  let body;
  try {
    body = await readJsonBody(req);
  } catch (err) {
    return sendJson(res, err.statusCode || 400, {
      error: scrubSecret(err.message, apiKey),
    });
  }

  let validated;
  try {
    validated = validateContents(body?.contents);
    const attachmentResult = validateAndConvertAttachments(
      body?.attachments,
      validated.totalBytes
    );
    if (attachmentResult.parts.length > 0) {
      const lastEntry = validated.contents[validated.contents.length - 1];
      if (!lastEntry || lastEntry.role !== "user") {
        const err = new Error(
          "Attachments must accompany a user message at the end of contents."
        );
        err.statusCode = 400;
        throw err;
      }
      // Put multimodal/file parts before the user's question text
      lastEntry.parts = [...attachmentResult.parts, ...lastEntry.parts];
    }
  } catch (err) {
    return sendJson(res, err.statusCode || 400, {
      error: scrubSecret(err.message, apiKey),
    });
  }

  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    model
  )}:generateContent`;

  try {
    const bodyString = JSON.stringify({ contents: validated.contents });
    const upstreamRes = await sendToGeminiWithRetry(endpoint, bodyString, apiKey);

    let data = null;
    try {
      data = upstreamRes.rawText ? JSON.parse(upstreamRes.rawText) : null;
    } catch {
      data = null;
    }

    if (upstreamRes.status < 200 || upstreamRes.status >= 300) {
      const apiMessage =
        data?.error?.message ||
        (upstreamRes.rawText ? upstreamRes.rawText.slice(0, 300) : "");
      const friendlyError = mapUpstreamError(
        upstreamRes.status,
        apiMessage,
        model,
        apiKey
      );
      return sendJson(res, upstreamRes.status, { error: friendlyError });
    }

    const blockReason = data?.promptFeedback?.blockReason;
    if (blockReason) {
      return sendJson(res, 422, {
        error: `Gemini could not respond to this prompt (reason: ${blockReason}).`,
      });
    }

    const candidate = data?.candidates?.[0];
    const parts = candidate?.content?.parts;
    const text = Array.isArray(parts)
      ? parts
          .map((part) => (typeof part?.text === "string" ? part.text : ""))
          .join("")
          .trim()
      : "";

    if (!text) {
      const finishReason = candidate?.finishReason;
      return sendJson(res, 502, {
        error: finishReason
          ? `Gemini returned an empty response (finishReason: ${finishReason}).`
          : "Gemini returned an empty response.",
      });
    }

    return sendJson(res, 200, { text, model });
  } catch (err) {
    const code = err?.code || err?.cause?.code || err?.name || "UNKNOWN";
    console.error(
      "[geminiHandler] Upstream request failed:",
      code,
      scrubSecret(err?.message || "", apiKey)
    );
    const mapped = describeNetworkError(err, apiKey);
    return sendJson(res, mapped.status, { error: mapped.message });
  }
}
