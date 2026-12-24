const API_ENDPOINT = "/api/chat";

export async function sendGeminiRequest(
  contents,
  { signal, attachments } = {}
) {
  let response;

  const payload = { contents };
  if (Array.isArray(attachments) && attachments.length > 0) {
    payload.attachments = attachments;
  }

  try {
    response = await fetch(API_ENDPOINT, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify(payload),
      signal,
    });
  } catch (err) {
    if (err?.name === "AbortError") {
      throw err;
    }
    throw new Error(
      "Unable to reach the chat server. Make sure the app server is running and try again."
    );
  }

  let data = null;
  try {
    data = await response.json();
  } catch {
    data = null;
  }

  if (!response.ok) {
    if (data?.error) {
      throw new Error(data.error);
    }
    if (response.status === 413) {
      throw new Error(
        "The uploaded file is too large. Please attach a smaller image or document."
      );
    }
    if (response.status === 504) {
      throw new Error(
        "The Gemini API request timed out. Please try again or use a smaller file."
      );
    }
    throw new Error(`Request failed with status ${response.status}.`);
  }

  if (typeof data?.text !== "string" || !data.text.trim()) {
    throw new Error("Received an empty response from Gemini.");
  }

  return data.text;
}
