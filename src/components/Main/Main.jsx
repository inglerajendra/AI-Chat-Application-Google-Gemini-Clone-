import React, { useCallback, useContext, useEffect, useRef, useState } from "react";
import "./Main.css";
import { assets } from "../../assets/assets";
import { Context } from "../../Context/context";
import ReactMarkdown from "react-markdown";
import {
  ACCEPTED_FILE_EXTENSIONS,
  MAX_ATTACHMENTS,
  formatFileSize,
  processAttachmentFile,
  validateAttachmentFile,
} from "../../config/attachments";
import { useSpeechRecognition } from "../../hooks/useSpeechRecognition";
import ThemeMenu, { MoonIcon, SunIcon } from "../ThemeMenu/ThemeMenu";
import UserAvatar from "../UserAvatar/UserAvatar";

const Card = ({ text, icon, onClick }) => (
  <div
    className="card"
    role="button"
    tabIndex={0}
    onClick={onClick}
    onKeyDown={(event) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        onClick();
      }
    }}
  >
    <p>{text}</p>
    <img className="themed-icon" src={icon} alt="" />
  </div>
);

const AttachmentPreviewItem = ({ attachment, onRemove }) => (
  <div className="attachment-chip">
    {attachment.kind === "image" && attachment.previewUrl ? (
      <img
        src={attachment.previewUrl}
        alt={attachment.name}
        className="attachment-thumb"
      />
    ) : (
      <div className={`attachment-doc-icon doc-${attachment.kind}`}>
        {attachment.typeLabel}
      </div>
    )}
    <div className="attachment-meta">
      <span className="attachment-name" title={attachment.name}>
        {attachment.name}
      </span>
      <span className="attachment-details">
        {attachment.typeLabel} · {formatFileSize(attachment.size)}
      </span>
    </div>
    {onRemove && (
      <button
        type="button"
        className="attachment-remove-btn"
        onClick={() => onRemove(attachment.id)}
        aria-label={`Remove ${attachment.name}`}
        title="Remove attachment"
      >
        ×
      </button>
    )}
  </div>
);

const Main = () => {
  const {
    onSent,
    showResult,
    loading,
    resultData,
    setInput,
    input,
    messages,
    retryLastPrompt,
    activeConversationId,
    resolvedTheme,
    toggleTheme,
  } = useContext(Context);

  const [pendingAttachments, setPendingAttachments] = useState([]);
  const [isProcessingFiles, setIsProcessingFiles] = useState(false);
  const [attachmentError, setAttachmentError] = useState("");
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);

  const resultEndRef = useRef(null);
  const textareaRef = useRef(null);
  const fileInputRef = useRef(null);
  const profileMenuRef = useRef(null);

  useEffect(() => {
    if (!profileMenuOpen) return undefined;

    const handleClickOutside = (event) => {
      if (
        profileMenuRef.current &&
        !profileMenuRef.current.contains(event.target)
      ) {
        setProfileMenuOpen(false);
      }
    };
    const handleEscape = (event) => {
      if (event.key === "Escape") {
        setProfileMenuOpen(false);
      }
    };

    document.addEventListener("mousedown", handleClickOutside);
    document.addEventListener("keydown", handleEscape);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("keydown", handleEscape);
    };
  }, [profileMenuOpen]);

  const handleFinalTranscript = useCallback(
    (transcript) => {
      setInput((prev) => {
        const trimmedPrev = prev.trimEnd();
        return trimmedPrev ? `${trimmedPrev} ${transcript}` : transcript;
      });
    },
    [setInput]
  );

  const {
    isSupported: isSpeechSupported,
    isListening,
    language: speechLanguage,
    setLanguage: setSpeechLanguage,
    interimTranscript,
    error: speechError,
    clearError: clearSpeechError,
    stopListening,
    toggleListening,
  } = useSpeechRecognition({ onFinalTranscript: handleFinalTranscript });

  // Stop voice recording when switching chats or returning to New Chat
  useEffect(() => {
    stopListening();
  }, [activeConversationId, showResult, stopListening]);

  // Clear pending errors only when user navigates to a new/different chat
  const prevConversationRef = useRef(activeConversationId);
  useEffect(() => {
    if (prevConversationRef.current !== activeConversationId) {
      prevConversationRef.current = activeConversationId;
      setAttachmentError("");
      clearSpeechError();
    }
  }, [activeConversationId, clearSpeechError]);

  useEffect(() => {
    if (showResult && resultEndRef.current) {
      resultEndRef.current.scrollIntoView({ behavior: "smooth" });
    }
  }, [messages, loading, showResult]);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
  }, [input]);

  const canSend =
    (Boolean(input.trim()) || pendingAttachments.length > 0) &&
    !loading &&
    !isProcessingFiles;

  const handleSend = () => {
    if (!canSend) return;
    if (isListening) {
      stopListening();
    }
    const attachmentsToSend = pendingAttachments;
    setPendingAttachments([]);
    setAttachmentError("");
    clearSpeechError();
    onSent(input, attachmentsToSend);
  };

  const handleKeyDown = (event) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      handleSend();
    }
  };

  const handleOpenFilePicker = () => {
    if (loading || isProcessingFiles) return;
    setAttachmentError("");
    fileInputRef.current?.click();
  };

  const handleFileChange = async (event) => {
    const selectedFiles = Array.from(event.target.files || []);
    // Reset input value so selecting the same file again still triggers onChange
    event.target.value = "";
    if (selectedFiles.length === 0) return;

    setAttachmentError("");
    setIsProcessingFiles(true);

    const added = [];
    const errors = [];
    let workingList = [...pendingAttachments];

    try {
      for (const file of selectedFiles) {
        const validation = validateAttachmentFile(file, workingList);
        if (!validation.valid) {
          errors.push(validation.error);
          continue;
        }
        try {
          const processed = await processAttachmentFile(
            file,
            validation.mimeType,
            validation.kind
          );
          added.push(processed);
          workingList.push(processed);
        } catch (err) {
          errors.push(err?.message || `Could not read "${file.name}".`);
        }
      }

      if (added.length > 0) {
        setPendingAttachments((prev) =>
          [...prev, ...added].slice(0, MAX_ATTACHMENTS)
        );
      }
      if (errors.length > 0) {
        setAttachmentError(errors.join(" "));
      }
    } finally {
      setIsProcessingFiles(false);
    }
  };

  const handleRemoveAttachment = (id) => {
    setPendingAttachments((prev) => prev.filter((item) => item.id !== id));
    setAttachmentError("");
  };

  const activeInputError = attachmentError || speechError;
  const dismissInputError = () => {
    if (attachmentError) setAttachmentError("");
    if (speechError) clearSpeechError();
  };

  const cardsData = [
    {
      text: "Suggest beautiful places to see on an upcoming road trip",
      icon: assets.compass_icon,
    },
    {
      text: "Briefly summarize this concept: urban planning",
      icon: assets.bulb_icon,
    },
    {
      text: "Brainstorm team bonding activities for our work retreat",
      icon: assets.message_icon,
    },
    {
      text: "Improve the readability of the following code",
      icon: assets.code_icon,
    },
  ];

  return (
    <div className="main">
      <div className="nav">
        <p className="nav-brand">Gemini</p>
        <div className="nav-actions">
          <button
            type="button"
            className="theme-toggle-btn"
            onClick={toggleTheme}
            aria-label={
              resolvedTheme === "dark"
                ? "Switch to light mode"
                : "Switch to dark mode"
            }
            title={
              resolvedTheme === "dark"
                ? "Switch to light mode"
                : "Switch to dark mode"
            }
          >
            {resolvedTheme === "dark" ? <SunIcon /> : <MoonIcon />}
          </button>

          <div className="profile-menu-wrapper" ref={profileMenuRef}>
            <button
              type="button"
              className="profile-avatar-btn"
              onClick={() => setProfileMenuOpen((prev) => !prev)}
              aria-haspopup="menu"
              aria-expanded={profileMenuOpen}
              aria-label="Profile and theme menu"
              title="Appearance settings"
            >
              <UserAvatar />
            </button>
            {profileMenuOpen && (
              <ThemeMenu
                placement="header"
                onSelect={() => setProfileMenuOpen(false)}
              />
            )}
          </div>
        </div>
      </div>

      <div className="main-container">
        {!showResult ? (
          <>
            <div className="greet">
              <p>
                <span>Hello, Rajendra</span>{" "}
              </p>
              <p>How can I help you today?</p>
            </div>

            <div className="cards">
              {!resultData &&
                cardsData.map((card, index) => (
                  <Card
                    key={index}
                    text={card.text}
                    icon={card.icon}
                    onClick={() => onSent(card.text)}
                  />
                ))}
            </div>
          </>
        ) : (
          <div className="result">
            {messages.map((message, index) => {
              const isLastError =
                message.isError && index === messages.length - 1;

              if (message.role === "user") {
                const hasAttachments =
                  Array.isArray(message.attachments) &&
                  message.attachments.length > 0;
                return (
                  <div key={message.id} className="result-title">
                    {hasAttachments && (
                      <div className="message-attachments">
                        {message.attachments.map((att) => (
                          <AttachmentPreviewItem
                            key={att.id}
                            attachment={att}
                          />
                        ))}
                      </div>
                    )}
                    <p className="user-bubble">{message.text}</p>
                  </div>
                );
              }

              return (
                <div key={message.id} className="result-data">
                  <img src={assets.gemini_icon} alt="" />
                  {message.isError ? (
                    <div className="error-box" role="alert">
                      <p className="error-message">{message.text}</p>
                      {isLastError && !loading && (
                        <button
                          type="button"
                          className="retry-btn"
                          onClick={retryLastPrompt}
                        >
                          Retry
                        </button>
                      )}
                    </div>
                  ) : (
                    <div className="markdown">
                      <ReactMarkdown>{message.text}</ReactMarkdown>
                    </div>
                  )}
                </div>
              );
            })}

            {loading && (
              <div className="result-data">
                <img src={assets.gemini_icon} alt="" />
                <div className="loader" aria-label="Loading response">
                  <hr />
                  <hr />
                  <hr />
                </div>
              </div>
            )}

            <div ref={resultEndRef} />
          </div>
        )}

        <div className="main-bottom">
          {activeInputError && (
            <div className="input-error-banner" role="alert">
              <span>{activeInputError}</span>
              <button
                type="button"
                className="banner-dismiss-btn"
                onClick={dismissInputError}
                aria-label="Dismiss message"
              >
                ×
              </button>
            </div>
          )}

          {isListening && (
            <div className="voice-status-bar" role="status" aria-live="polite">
              <div className="voice-status-info">
                <span className="recording-dot" aria-hidden="true" />
                <span className="voice-status-label">
                  Listening ({speechLanguage === "hi-IN" ? "हिन्दी" : "English"})
                </span>
                {interimTranscript && (
                  <span className="voice-interim">“{interimTranscript}”</span>
                )}
              </div>
              <button
                type="button"
                className="voice-stop-btn"
                onClick={stopListening}
              >
                Stop
              </button>
            </div>
          )}

          {isProcessingFiles && (
            <div className="file-status-bar" role="status" aria-live="polite">
              Processing attachment(s)...
            </div>
          )}

          <div
            className={`search-box-wrapper${
              pendingAttachments.length > 0 ? " has-attachments" : ""
            }`}
          >
            {pendingAttachments.length > 0 && (
              <div className="attachment-preview-list">
                {pendingAttachments.map((att) => (
                  <AttachmentPreviewItem
                    key={att.id}
                    attachment={att}
                    onRemove={handleRemoveAttachment}
                  />
                ))}
              </div>
            )}

            <div className="search-box">
              <input
                ref={fileInputRef}
                type="file"
                multiple
                accept={ACCEPTED_FILE_EXTENSIONS}
                onChange={handleFileChange}
                className="hidden-file-input"
                tabIndex={-1}
                aria-hidden="true"
              />

              <textarea
                ref={textareaRef}
                rows={1}
                value={input}
                onChange={(event) => setInput(event.target.value)}
                onKeyDown={handleKeyDown}
                placeholder={
                  isListening ? "Listening... speak now" : "Ask Gemini"
                }
                aria-label="Message Gemini"
                disabled={loading}
              />

              <div className="search-box-actions">
                <button
                  type="button"
                  className="icon-btn"
                  onClick={handleOpenFilePicker}
                  disabled={loading || isProcessingFiles}
                  aria-label="Attach files"
                  title="Attach images or documents (PNG, JPG, WEBP, PDF, TXT, MD, CSV, JSON)"
                >
                  <img
                    className="themed-icon"
                    src={assets.gallery_icon}
                    alt=""
                  />
                </button>

                <button
                  type="button"
                  className={`lang-toggle-btn${
                    speechLanguage === "hi-IN" ? " is-hindi" : ""
                  }`}
                  onClick={() =>
                    setSpeechLanguage(
                      speechLanguage === "en-US" ? "hi-IN" : "en-US"
                    )
                  }
                  disabled={loading}
                  title="Switch voice input language (English / Hindi)"
                  aria-label={`Voice language: ${
                    speechLanguage === "hi-IN" ? "Hindi" : "English"
                  }. Click to switch.`}
                >
                  {speechLanguage === "hi-IN" ? "HI" : "EN"}
                </button>

                <button
                  type="button"
                  className={`icon-btn mic-btn${
                    isListening ? " is-recording" : ""
                  }${!isSpeechSupported ? " is-unsupported" : ""}`}
                  onClick={toggleListening}
                  disabled={loading}
                  aria-label={
                    isListening ? "Stop voice input" : "Start voice input"
                  }
                  aria-pressed={isListening}
                  title={
                    isSpeechSupported
                      ? isListening
                        ? "Stop recording"
                        : `Start voice input (${
                            speechLanguage === "hi-IN" ? "Hindi" : "English"
                          })`
                      : "Voice input not supported in this browser"
                  }
                >
                  <img className="themed-icon" src={assets.mic_icon} alt="" />
                </button>

                {input.trim() || pendingAttachments.length > 0 || loading ? (
                  <button
                    type="button"
                    className={`send-btn${canSend ? "" : " disabled"}`}
                    onClick={handleSend}
                    disabled={!canSend}
                    aria-label="Send message"
                  >
                    <img
                      className="searchbtn themed-icon"
                      src={assets.send_icon}
                      alt=""
                    />
                  </button>
                ) : null}
              </div>
            </div>
          </div>

          <p className="bottom-info">
            Gemini can make mistakes, so double check it
          </p>
        </div>
      </div>
    </div>
  );
};

export default Main;
