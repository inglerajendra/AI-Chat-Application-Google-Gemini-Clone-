import { createContext, useCallback, useEffect, useRef, useState } from "react";
import { sendGeminiRequest } from "../config/geminiApi";
import {
  MAX_TOTAL_BYTES,
  serializeAttachmentsForApi,
} from "../config/attachments";
import {
  createConversation as apiCreateConversation,
  deleteConversation as apiDeleteConversation,
  fetchConversation as apiFetchConversation,
  fetchConversations as apiFetchConversations,
  renameConversation as apiRenameConversation,
  saveConversationMessages as apiSaveMessages,
} from "../config/conversationsApi";

// eslint-disable-next-line react-refresh/only-export-components
export const Context = createContext();

const DEFAULT_ATTACHMENT_PROMPT = "Please analyze the attached file(s).";
const THEME_STORAGE_KEY = "gemini-clone-theme";
const MAX_AUTO_TITLE_LENGTH = 60;
const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function isUuid(value) {
  return typeof value === "string" && UUID_REGEX.test(value);
}

function readInitialThemePreference() {
  if (typeof window === "undefined") return "system";
  try {
    const saved = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (saved === "light" || saved === "dark" || saved === "system") {
      return saved;
    }
  } catch {
    // Ignore storage access errors
  }
  return "system";
}

function getSystemTheme() {
  if (typeof window === "undefined" || !window.matchMedia) return "light";
  return window.matchMedia("(prefers-color-scheme: dark)").matches
    ? "dark"
    : "light";
}

function applyResolvedTheme(resolved) {
  if (typeof document === "undefined") return;
  document.documentElement.setAttribute("data-theme", resolved);
  document.documentElement.style.colorScheme = resolved;
}

function createLocalId(prefix) {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

function formatTextAttachmentPart(att) {
  return {
    text: `Attached file: "${att.name}" (${att.mimeType})\n---\n${att.textContent}\n---`,
  };
}

function buildGeminiContents(historyMessages, userText, currentAttachments) {
  const validHistory = historyMessages.filter(
    (msg) =>
      !msg.isError &&
      ((typeof msg.text === "string" && msg.text.trim()) ||
        (Array.isArray(msg.attachments) && msg.attachments.length > 0))
  );

  // Reserve room for the current turn's attachments first
  let inlineBytesBudget =
    MAX_TOTAL_BYTES -
    (Array.isArray(currentAttachments)
      ? currentAttachments.reduce(
          (sum, att) => sum + (att.kind === "text" ? 0 : att.size || 0),
          0
        )
      : 0);

  // Build history from newest to oldest so recent binary attachments stay within budget
  const historyContents = [];
  for (let i = validHistory.length - 1; i >= 0; i -= 1) {
    const msg = validHistory[i];
    const parts = [];

    if (msg.role === "user" && Array.isArray(msg.attachments)) {
      for (const att of msg.attachments) {
        if (att.kind === "text" && typeof att.textContent === "string") {
          parts.push(formatTextAttachmentPart(att));
        } else if (
          (att.kind === "image" || att.kind === "pdf") &&
          typeof att.dataBase64 === "string"
        ) {
          const attSize = att.size || 0;
          if (attSize > 0 && attSize <= inlineBytesBudget) {
            inlineBytesBudget -= attSize;
            parts.push({
              inline_data: {
                mime_type: att.mimeType,
                data: att.dataBase64,
              },
            });
          } else {
            parts.push({
              text: `[Previously attached ${att.typeLabel}: "${att.name}"]`,
            });
          }
        }
      }
    }

    if (typeof msg.text === "string" && msg.text.trim()) {
      parts.push({ text: msg.text.trim() });
    }

    if (parts.length > 0) {
      historyContents.unshift({
        role: msg.role === "model" ? "model" : "user",
        parts,
      });
    }
  }

  historyContents.push({
    role: "user",
    parts: [{ text: userText }],
  });

  return historyContents;
}

function buildConversationTitle(text, attachments) {
  const singleLine = (text || "").replace(/\s+/g, " ").trim();
  if (singleLine) {
    return singleLine.length > MAX_AUTO_TITLE_LENGTH
      ? `${singleLine.slice(0, MAX_AUTO_TITLE_LENGTH - 3).trimEnd()}...`
      : singleLine;
  }
  if (Array.isArray(attachments) && attachments.length > 0) {
    const label =
      attachments.length === 1
        ? attachments[0].name
        : `${attachments[0].name} (+${attachments.length - 1})`;
    return label.slice(0, MAX_AUTO_TITLE_LENGTH);
  }
  return "New Chat";
}

function mapDbMessageToUi(dbMsg) {
  return {
    id: dbMsg.id,
    role: dbMsg.role === "assistant" ? "model" : "user",
    text: dbMsg.content,
    createdAt: dbMsg.created_at,
    attachments: [],
    persisted: true,
  };
}

const ContextProvider = (props) => {
  const [input, setInput] = useState("");
  const [recentPrompt, setRecentPrompt] = useState("");
  const [prevPrompts, setPrevPrompts] = useState([]);
  const [showResult, setShowResult] = useState(false);
  const [loading, setLoading] = useState(false);
  const [resultData, setResultData] = useState("");
  const [messages, setMessages] = useState([]);
  const [conversations, setConversations] = useState([]);
  const [conversationsLoading, setConversationsLoading] = useState(true);
  const [conversationsError, setConversationsError] = useState("");
  const [activeConversationId, setActiveConversationId] = useState(null);
  const [error, setError] = useState(null);
  const [lastFailedRequest, setLastFailedRequest] = useState(null);
  const [themePreference, setThemePreferenceState] = useState(
    readInitialThemePreference
  );
  const [resolvedTheme, setResolvedTheme] = useState(() => {
    const pref = readInitialThemePreference();
    return pref === "system" ? getSystemTheme() : pref;
  });

  useEffect(() => {
    const updateTheme = () => {
      const nextResolved =
        themePreference === "system" ? getSystemTheme() : themePreference;
      setResolvedTheme(nextResolved);
      applyResolvedTheme(nextResolved);
    };

    updateTheme();

    if (
      themePreference !== "system" ||
      typeof window === "undefined" ||
      !window.matchMedia
    ) {
      return undefined;
    }

    const mediaQuery = window.matchMedia("(prefers-color-scheme: dark)");
    const handleChange = () => updateTheme();

    if (mediaQuery.addEventListener) {
      mediaQuery.addEventListener("change", handleChange);
      return () => mediaQuery.removeEventListener("change", handleChange);
    }
    mediaQuery.addListener(handleChange);
    return () => mediaQuery.removeListener(handleChange);
  }, [themePreference]);

  const setThemePreference = useCallback((nextPref) => {
    if (nextPref !== "light" && nextPref !== "dark" && nextPref !== "system") {
      return;
    }
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, nextPref);
    } catch {
      // Ignore storage access errors
    }
    const nextResolved = nextPref === "system" ? getSystemTheme() : nextPref;
    setThemePreferenceState(nextPref);
    setResolvedTheme(nextResolved);
    applyResolvedTheme(nextResolved);
  }, []);

  const toggleTheme = useCallback(() => {
    const next = resolvedTheme === "dark" ? "light" : "dark";
    setThemePreference(next);
  }, [resolvedTheme, setThemePreference]);

  const isSendingRef = useRef(false);
  const requestIdRef = useRef(0);
  const abortControllerRef = useRef(null);
  const messagesRef = useRef(messages);
  messagesRef.current = messages;
  const activeConversationIdRef = useRef(activeConversationId);
  activeConversationIdRef.current = activeConversationId;

  const refreshConversations = useCallback(async ({ signal } = {}) => {
    setConversationsLoading(true);
    setConversationsError("");
    try {
      const list = await apiFetchConversations({ signal });
      setConversations(list);
      setPrevPrompts(list.map((c) => c.title));
    } catch (err) {
      if (err?.name === "AbortError") return;
      setConversationsError(
        err?.message || "Failed to load conversation history."
      );
    } finally {
      setConversationsLoading(false);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    refreshConversations({ signal: controller.signal });
    return () => controller.abort();
  }, [refreshConversations]);

  const clearConversationsError = useCallback(() => {
    setConversationsError("");
  }, []);

  const abortActiveRequest = useCallback(() => {
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
    }
    requestIdRef.current += 1;
    isSendingRef.current = false;
  }, []);

  const upsertConversationEntry = useCallback((entry) => {
    if (!entry?.id) return;
    setConversations((prev) => {
      const existingIndex = prev.findIndex((c) => c.id === entry.id);
      const merged =
        existingIndex === -1
          ? entry
          : { ...prev[existingIndex], ...entry };
      const filtered = prev.filter((c) => c.id !== entry.id);
      const next = [merged, ...filtered];
      setPrevPrompts(next.map((c) => c.title));
      return next;
    });
  }, []);

  const newChat = useCallback(() => {
    abortActiveRequest();
    setLoading(false);
    setShowResult(false);
    setResultData("");
    setRecentPrompt("");
    setMessages([]);
    setError(null);
    setLastFailedRequest(null);
    setInput("");
    setActiveConversationId(null);
  }, [abortActiveRequest]);

  const loadConversation = useCallback(
    async (conversationId) => {
      if (!conversationId) return;

      abortActiveRequest();
      const requestId = requestIdRef.current;
      const controller = new AbortController();
      abortControllerRef.current = controller;

      setLoading(true);
      setShowResult(true);
      setError(null);
      setLastFailedRequest(null);
      setConversationsError("");
      setActiveConversationId(conversationId);
      setMessages([]);
      setResultData("");
      setInput("");

      try {
        const conversation = await apiFetchConversation(conversationId, {
          signal: controller.signal,
        });
        if (requestIdRef.current !== requestId) return;

        if (!conversation) {
          setConversationsError("Conversation was not found.");
          setShowResult(false);
          setActiveConversationId(null);
          return;
        }

        const uiMessages = Array.isArray(conversation.messages)
          ? conversation.messages.map(mapDbMessageToUi)
          : [];
        setMessages(uiMessages);
        setRecentPrompt(conversation.title);

        const lastModel = [...uiMessages]
          .reverse()
          .find((m) => m.role === "model" && !m.isError);
        setResultData(lastModel ? lastModel.text : "");
      } catch (err) {
        if (requestIdRef.current !== requestId || err?.name === "AbortError") {
          return;
        }
        setConversationsError(
          err?.message || "Failed to load conversation messages."
        );
        setError(err?.message || "Failed to load conversation messages.");
      } finally {
        if (requestIdRef.current === requestId) {
          abortControllerRef.current = null;
          setLoading(false);
        }
      }
    },
    [abortActiveRequest]
  );

  const renameConversationById = useCallback(
    async (conversationId, newTitle) => {
      const trimmed = (newTitle || "").replace(/\s+/g, " ").trim();
      if (!trimmed) {
        throw new Error("Conversation title cannot be empty.");
      }
      setConversationsError("");
      const updated = await apiRenameConversation(conversationId, trimmed);
      if (updated) {
        setConversations((prev) => {
          const next = prev.map((c) =>
            c.id === conversationId ? { ...c, ...updated } : c
          );
          setPrevPrompts(next.map((c) => c.title));
          return next;
        });
        if (activeConversationIdRef.current === conversationId) {
          setRecentPrompt(updated.title);
        }
      }
      return updated;
    },
    []
  );

  const deleteConversationById = useCallback(
    async (conversationId) => {
      setConversationsError("");
      await apiDeleteConversation(conversationId);
      setConversations((prev) => {
        const next = prev.filter((c) => c.id !== conversationId);
        setPrevPrompts(next.map((c) => c.title));
        return next;
      });
      if (activeConversationIdRef.current === conversationId) {
        newChat();
      }
    },
    [newChat]
  );

  const executePrompt = useCallback(
    async (
      trimmedPrompt,
      { isRetry = false, attachments = [], persistedUser = false } = {}
    ) => {
      const safeAttachments = Array.isArray(attachments) ? attachments : [];
      const effectivePrompt =
        trimmedPrompt ||
        (safeAttachments.length > 0 ? DEFAULT_ATTACHMENT_PROMPT : "");

      if (!effectivePrompt || isSendingRef.current) return;

      isSendingRef.current = true;
      const requestId = ++requestIdRef.current;
      const controller = new AbortController();
      abortControllerRef.current = controller;

      setLoading(true);
      setShowResult(true);
      setError(null);
      setLastFailedRequest(null);
      setResultData("");
      setRecentPrompt(effectivePrompt);

      let conversationId = activeConversationIdRef.current;

      let baseMessages = messagesRef.current;
      let nextMessages;
      let userMessageAlreadyPersisted = isRetry && persistedUser;

      if (isRetry) {
        // Drop trailing error bubble and reuse the preceding user message
        baseMessages = baseMessages.filter((msg, idx, arr) => {
          const isLast = idx === arr.length - 1;
          return !(isLast && msg.isError);
        });
        const historyBeforeUser =
          baseMessages.length > 0 &&
          baseMessages[baseMessages.length - 1].role === "user"
            ? baseMessages.slice(0, -1)
            : baseMessages;
        nextMessages = [...baseMessages];
        baseMessages = historyBeforeUser;
      } else {
        const userMessage = {
          id: createLocalId("msg"),
          role: "user",
          text: effectivePrompt,
          attachments: safeAttachments,
          persisted: false,
        };
        nextMessages = [...baseMessages, userMessage];
        setInput("");
      }

      const firstUser = nextMessages.find((m) => m.role === "user");
      const conversationTitle = buildConversationTitle(
        firstUser?.text || effectivePrompt,
        firstUser?.attachments || safeAttachments
      );

      setMessages(nextMessages);

      // Persist conversation and user prompt to PostgreSQL
      let persistedConvId = isUuid(conversationId) ? conversationId : null;
      const ensureConversationAndUserSaved = async () => {
        if (!persistedConvId) {
          const created = await apiCreateConversation(conversationTitle);
          if (!created?.id) return null;
          persistedConvId = created.id;
          if (requestIdRef.current === requestId) {
            setActiveConversationId(created.id);
            activeConversationIdRef.current = created.id;
            upsertConversationEntry(created);
          }
        }
        if (!userMessageAlreadyPersisted && persistedConvId) {
          const savedUsers = await apiSaveMessages(persistedConvId, [
            { role: "user", content: effectivePrompt },
          ]);
          userMessageAlreadyPersisted = true;
          const savedUserRow = savedUsers[0];
          if (savedUserRow && requestIdRef.current === requestId) {
            nextMessages = nextMessages.map((msg, idx) =>
              idx === nextMessages.length - 1 && msg.role === "user"
                ? { ...msg, id: savedUserRow.id, persisted: true }
                : msg
            );
            setMessages(nextMessages);
          }
        }
        return persistedConvId;
      };

      try {
        try {
          await ensureConversationAndUserSaved();
        } catch (dbErr) {
          if (requestIdRef.current === requestId) {
            setConversationsError(
              dbErr?.message || "Could not save message to PostgreSQL."
            );
          }
        }

        const contents = buildGeminiContents(
          baseMessages,
          effectivePrompt,
          safeAttachments
        );
        const apiAttachments = serializeAttachmentsForApi(safeAttachments);
        const responseText = await sendGeminiRequest(contents, {
          signal: controller.signal,
          attachments: apiAttachments,
        });

        if (requestIdRef.current !== requestId) return;

        let modelMessage = {
          id: createLocalId("msg"),
          role: "model",
          text: responseText,
          persisted: false,
        };

        // Persist assistant response to PostgreSQL
        try {
          const targetId = await ensureConversationAndUserSaved();
          if (targetId) {
            const savedAssistant = await apiSaveMessages(targetId, [
              { role: "assistant", content: responseText },
            ]);
            if (savedAssistant[0]) {
              modelMessage = {
                ...modelMessage,
                id: savedAssistant[0].id,
                persisted: true,
              };
            }
            upsertConversationEntry({
              id: targetId,
              updated_at: new Date().toISOString(),
            });
          }
        } catch (dbErr) {
          if (requestIdRef.current === requestId) {
            setConversationsError(
              dbErr?.message || "Response received, but failed to save to PostgreSQL."
            );
          }
        }

        if (requestIdRef.current !== requestId) return;

        const updatedMessages = [...nextMessages, modelMessage];
        setResultData(responseText);
        setMessages(updatedMessages);
      } catch (err) {
        if (requestIdRef.current !== requestId || err?.name === "AbortError") {
          return;
        }

        const errorText =
          err?.message || "Something went wrong while fetching the response.";
        const errorMessage = {
          id: createLocalId("msg"),
          role: "model",
          text: errorText,
          isError: true,
        };
        const updatedMessages = [...nextMessages, errorMessage];
        setError(errorText);
        setLastFailedRequest({
          prompt: effectivePrompt,
          attachments: safeAttachments,
          persistedUser: userMessageAlreadyPersisted,
        });
        setMessages(updatedMessages);
      } finally {
        if (requestIdRef.current === requestId) {
          abortControllerRef.current = null;
          isSendingRef.current = false;
          setLoading(false);
        }
      }
    },
    [upsertConversationEntry]
  );

  const onSent = useCallback(
    async (prompt, attachments = []) => {
      // Guard against accidental event objects passed via onClick={onSent}
      const rawPrompt = typeof prompt === "string" ? prompt : input;
      const trimmedPrompt = rawPrompt.trim();
      const safeAttachments = Array.isArray(attachments) ? attachments : [];
      if (!trimmedPrompt && safeAttachments.length === 0) return;
      await executePrompt(trimmedPrompt, {
        isRetry: false,
        attachments: safeAttachments,
      });
    },
    [executePrompt, input]
  );

  const retryLastPrompt = useCallback(async () => {
    if (!lastFailedRequest) return;
    await executePrompt(lastFailedRequest.prompt, {
      isRetry: true,
      attachments: lastFailedRequest.attachments || [],
      persistedUser: Boolean(lastFailedRequest.persistedUser),
    });
  }, [executePrompt, lastFailedRequest]);

  const contextValue = {
    prevPrompts,
    setPrevPrompts,
    onSent,
    setRecentPrompt,
    recentPrompt,
    showResult,
    loading,
    resultData,
    input,
    setInput,
    newChat,
    messages,
    conversations,
    conversationsLoading,
    conversationsError,
    clearConversationsError,
    refreshConversations,
    activeConversationId,
    loadConversation,
    renameConversationById,
    deleteConversationById,
    error,
    lastFailedPrompt: lastFailedRequest?.prompt || null,
    retryLastPrompt,
    themePreference,
    resolvedTheme,
    setThemePreference,
    toggleTheme,
  };

  return (
    <Context.Provider value={contextValue}>{props.children}</Context.Provider>
  );
};

export default ContextProvider;
