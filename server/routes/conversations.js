import express from "express";
import { mapDatabaseError } from "../db/pool.js";
import { createConversationRepository } from "../repositories/conversationRepository.js";

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MAX_TITLE_LENGTH = 255;
const MAX_MESSAGE_CONTENT_LENGTH = 100000;
const MAX_BATCH_MESSAGES = 20;
const ALLOWED_ROLES = new Set(["user", "assistant"]);

function isValidUuid(value) {
  return typeof value === "string" && UUID_REGEX.test(value.trim());
}

function normalizeTitle(rawTitle) {
  if (typeof rawTitle !== "string") return "";
  return rawTitle.replace(/\s+/g, " ").trim().slice(0, MAX_TITLE_LENGTH);
}

function requireSession(req, res, next) {
  const sessionId = req.get("x-session-id");
  if (!isValidUuid(sessionId)) {
    return res.status(400).json({
      error: "A valid UUID x-session-id header is required.",
    });
  }
  req.sessionId = sessionId.trim().toLowerCase();
  return next();
}

function validateConversationId(req, res, next) {
  const id = req.params.id;
  if (!isValidUuid(id)) {
    return res.status(400).json({
      error: "Invalid conversation ID format. Expected a UUID.",
    });
  }
  req.conversationId = id.trim().toLowerCase();
  return next();
}

function normalizeMessagesInput(body) {
  const list = Array.isArray(body?.messages)
    ? body.messages
    : body && typeof body === "object" && ("role" in body || "content" in body)
      ? [{ role: body.role, content: body.content }]
      : null;

  if (!list || list.length === 0) {
    return {
      error:
        "Request body must contain a message ({ role, content }) or a non-empty messages array.",
    };
  }

  if (list.length > MAX_BATCH_MESSAGES) {
    return {
      error: `Cannot save more than ${MAX_BATCH_MESSAGES} messages in a single request.`,
    };
  }

  const normalized = [];
  for (const item of list) {
    if (!item || typeof item !== "object") {
      return { error: "Each message must be an object with role and content." };
    }
    const role = typeof item.role === "string" ? item.role.trim().toLowerCase() : "";
    if (!ALLOWED_ROLES.has(role)) {
      return { error: 'Message role must be either "user" or "assistant".' };
    }
    if (typeof item.content !== "string") {
      return { error: "Message content must be a string." };
    }
    const content = item.content.trim();
    if (!content) {
      return { error: "Message content cannot be empty." };
    }
    if (content.length > MAX_MESSAGE_CONTENT_LENGTH) {
      return {
        error: `Message content exceeds the ${MAX_MESSAGE_CONTENT_LENGTH} character limit.`,
      };
    }
    normalized.push({ role, content });
  }

  return { messages: normalized };
}

function handleRouteError(res, err) {
  const mapped = mapDatabaseError(err);
  if (mapped.status >= 500) {
    console.error("[conversations]", err?.code || err?.name || "ERROR", err?.message || "");
  }
  return res.status(mapped.status).json({ error: mapped.message });
}

export function createConversationsRouter({
  env = process.env,
  repository = createConversationRepository(env),
} = {}) {
  const router = express.Router();

  router.use(requireSession);

  // POST /api/conversations — Create conversation
  router.post("/", async (req, res) => {
    try {
      const rawTitle = req.body?.title;
      const title =
        rawTitle === undefined ? "New Chat" : normalizeTitle(rawTitle);

      if (!title) {
        return res.status(400).json({ error: "Conversation title cannot be empty." });
      }

      const conversation = await repository.createConversation(
        req.sessionId,
        title
      );
      return res.status(201).json({ conversation });
    } catch (err) {
      return handleRouteError(res, err);
    }
  });

  // GET /api/conversations — Fetch conversation history for session
  router.get("/", async (req, res) => {
    try {
      const conversations = await repository.listConversationsBySession(
        req.sessionId
      );
      return res.status(200).json({ conversations });
    } catch (err) {
      return handleRouteError(res, err);
    }
  });

  // GET /api/conversations/:id — Fetch conversation with messages
  router.get("/:id", validateConversationId, async (req, res) => {
    try {
      const conversation = await repository.getConversationWithMessages(
        req.conversationId,
        req.sessionId
      );
      if (!conversation) {
        return res.status(404).json({ error: "Conversation not found." });
      }
      return res.status(200).json({ conversation });
    } catch (err) {
      return handleRouteError(res, err);
    }
  });

  // PATCH /api/conversations/:id — Rename conversation
  router.patch("/:id", validateConversationId, async (req, res) => {
    try {
      const title = normalizeTitle(req.body?.title);
      if (!title) {
        return res.status(400).json({
          error: "A non-empty conversation title is required.",
        });
      }

      const conversation = await repository.renameConversation(
        req.conversationId,
        req.sessionId,
        title
      );
      if (!conversation) {
        return res.status(404).json({ error: "Conversation not found." });
      }
      return res.status(200).json({ conversation });
    } catch (err) {
      return handleRouteError(res, err);
    }
  });

  // DELETE /api/conversations/:id — Delete conversation (cascades messages)
  router.delete("/:id", validateConversationId, async (req, res) => {
    try {
      const deleted = await repository.deleteConversation(
        req.conversationId,
        req.sessionId
      );
      if (!deleted) {
        return res.status(404).json({ error: "Conversation not found." });
      }
      return res.status(200).json({ deleted: true, id: req.conversationId });
    } catch (err) {
      return handleRouteError(res, err);
    }
  });

  // POST /api/conversations/:id/messages — Save one or more messages
  router.post("/:id/messages", validateConversationId, async (req, res) => {
    try {
      const parsed = normalizeMessagesInput(req.body);
      if (parsed.error) {
        return res.status(400).json({ error: parsed.error });
      }

      const saved = await repository.addMessages(
        req.conversationId,
        req.sessionId,
        parsed.messages
      );
      if (!saved) {
        return res.status(404).json({ error: "Conversation not found." });
      }
      return res.status(201).json({ messages: saved });
    } catch (err) {
      return handleRouteError(res, err);
    }
  });

  return router;
}
