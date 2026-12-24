import { getOrCreateSessionId } from "../utils/session";

const BASE_URL = "/api/conversations";

async function request(path, { method = "GET", body, signal } = {}) {
  const sessionId = getOrCreateSessionId();
  const headers = {
    "x-session-id": sessionId,
  };

  if (body !== undefined) {
    headers["Content-Type"] = "application/json";
  }

  let response;
  try {
    response = await fetch(`${BASE_URL}${path}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal,
    });
  } catch (err) {
    if (err?.name === "AbortError") throw err;
    throw new Error("Could not reach the conversations server.");
  }

  let data = null;
  try {
    data = await response.json();
  } catch {
    data = null;
  }

  if (!response.ok) {
    throw new Error(
      data?.error || `Conversation request failed with status ${response.status}.`
    );
  }

  return data;
}

export async function fetchConversations({ signal } = {}) {
  const data = await request("", { method: "GET", signal });
  return Array.isArray(data?.conversations) ? data.conversations : [];
}

export async function fetchConversation(conversationId, { signal } = {}) {
  const data = await request(`/${encodeURIComponent(conversationId)}`, {
    method: "GET",
    signal,
  });
  return data?.conversation || null;
}

export async function createConversation(title) {
  const data = await request("", {
    method: "POST",
    body: { title },
  });
  return data?.conversation || null;
}

export async function renameConversation(conversationId, title) {
  const data = await request(`/${encodeURIComponent(conversationId)}`, {
    method: "PATCH",
    body: { title },
  });
  return data?.conversation || null;
}

export async function deleteConversation(conversationId) {
  return request(`/${encodeURIComponent(conversationId)}`, {
    method: "DELETE",
  });
}

export async function saveConversationMessages(conversationId, messages) {
  const data = await request(
    `/${encodeURIComponent(conversationId)}/messages`,
    {
      method: "POST",
      body: { messages },
    }
  );
  return Array.isArray(data?.messages) ? data.messages : [];
}
