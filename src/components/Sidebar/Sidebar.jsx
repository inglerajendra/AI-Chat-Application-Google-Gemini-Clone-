import React, { useContext, useEffect, useRef, useState } from "react";
import "./Sidebar.css";
import { assets } from "../../assets/assets";
import { Context } from "../../Context/context";
import ThemeMenu from "../ThemeMenu/ThemeMenu";

const EditIcon = () => (
  <svg
    width="14"
    height="14"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <path d="M12 20h9" />
    <path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z" />
  </svg>
);

const TrashIcon = () => (
  <svg
    width="14"
    height="14"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <path d="M3 6h18" />
    <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6" />
    <path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
  </svg>
);

const Sidebar = () => {
  const [extended, setExtended] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [editingTitle, setEditingTitle] = useState("");
  const [confirmDeleteId, setConfirmDeleteId] = useState(null);
  const [busyId, setBusyId] = useState(null);
  const [actionError, setActionError] = useState("");

  const settingsRef = useRef(null);
  const editInputRef = useRef(null);

  const {
    conversations,
    conversationsLoading,
    conversationsError,
    clearConversationsError,
    activeConversationId,
    loadConversation,
    renameConversationById,
    deleteConversationById,
    newChat,
  } = useContext(Context);

  useEffect(() => {
    if (editingId && editInputRef.current) {
      editInputRef.current.focus();
      editInputRef.current.select();
    }
  }, [editingId]);

  useEffect(() => {
    if (!settingsOpen) return undefined;

    const handleClickOutside = (event) => {
      if (settingsRef.current && !settingsRef.current.contains(event.target)) {
        setSettingsOpen(false);
      }
    };
    const handleEscape = (event) => {
      if (event.key === "Escape") {
        setSettingsOpen(false);
      }
    };

    document.addEventListener("mousedown", handleClickOutside);
    document.addEventListener("keydown", handleEscape);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("keydown", handleEscape);
    };
  }, [settingsOpen]);

  const startRename = (item, event) => {
    event.stopPropagation();
    setConfirmDeleteId(null);
    setActionError("");
    setEditingId(item.id);
    setEditingTitle(item.title);
  };

  const cancelRename = () => {
    setEditingId(null);
    setEditingTitle("");
  };

  const submitRename = async (conversationId) => {
    const trimmed = editingTitle.trim();
    if (!trimmed) {
      setActionError("Conversation title cannot be empty.");
      return;
    }
    setBusyId(conversationId);
    setActionError("");
    try {
      await renameConversationById(conversationId, trimmed);
      setEditingId(null);
      setEditingTitle("");
    } catch (err) {
      setActionError(err?.message || "Could not rename conversation.");
    } finally {
      setBusyId(null);
    }
  };

  const requestDelete = (item, event) => {
    event.stopPropagation();
    setEditingId(null);
    setActionError("");
    setConfirmDeleteId(item.id);
  };

  const cancelDelete = (event) => {
    event.stopPropagation();
    setConfirmDeleteId(null);
  };

  const confirmDelete = async (conversationId, event) => {
    event.stopPropagation();
    setBusyId(conversationId);
    setActionError("");
    try {
      await deleteConversationById(conversationId);
      setConfirmDeleteId(null);
    } catch (err) {
      setActionError(err?.message || "Could not delete conversation.");
    } finally {
      setBusyId(null);
    }
  };

  const formatTitle = (title) => {
    const safeTitle = title || "New Chat";
    return safeTitle.length > 20 ? `${safeTitle.slice(0, 20)}...` : safeTitle;
  };

  const visibleError = actionError || conversationsError;

  return (
    <div className={`sidebar${extended ? " is-extended" : ""}`}>
      <div className="top">
        <img
          onClick={() => setExtended((prev) => !prev)}
          className="menu themed-icon"
          src={assets.menu_icon}
          alt="Menu"
        />
        <div onClick={() => newChat()} className="new-chat">
          <img className="themed-icon" src={assets.plus_icon} alt="" />
          {extended ? <p>New Chat</p> : null}
        </div>
        {extended ? (
          <div className="recent">
            <p className="recent-title">Recent</p>

            {visibleError && (
              <div className="sidebar-error" role="alert">
                <span>{visibleError}</span>
                <button
                  type="button"
                  className="sidebar-error-dismiss"
                  onClick={() => {
                    setActionError("");
                    clearConversationsError();
                  }}
                  aria-label="Dismiss error"
                >
                  ×
                </button>
              </div>
            )}

            {conversationsLoading ? (
              <p className="recent-status">Loading chats...</p>
            ) : conversations.length === 0 ? (
              <p className="recent-status">No conversations yet</p>
            ) : (
              conversations.map((item) => {
                const isActive = item.id === activeConversationId;
                const isEditing = editingId === item.id;
                const isConfirmingDelete = confirmDeleteId === item.id;
                const isBusy = busyId === item.id;

                if (isEditing) {
                  return (
                    <div key={item.id} className="recent-entry is-editing">
                      <input
                        ref={editInputRef}
                        type="text"
                        className="rename-input"
                        value={editingTitle}
                        maxLength={255}
                        disabled={isBusy}
                        onChange={(e) => setEditingTitle(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault();
                            submitRename(item.id);
                          } else if (e.key === "Escape") {
                            cancelRename();
                          }
                        }}
                        aria-label="Rename conversation"
                      />
                      <div className="inline-action-btns">
                        <button
                          type="button"
                          className="inline-btn is-primary"
                          disabled={isBusy}
                          onClick={() => submitRename(item.id)}
                        >
                          Save
                        </button>
                        <button
                          type="button"
                          className="inline-btn"
                          disabled={isBusy}
                          onClick={cancelRename}
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  );
                }

                if (isConfirmingDelete) {
                  return (
                    <div key={item.id} className="recent-entry is-confirming">
                      <span className="delete-confirm-text">
                        Delete this chat?
                      </span>
                      <div className="inline-action-btns">
                        <button
                          type="button"
                          className="inline-btn is-danger"
                          disabled={isBusy}
                          onClick={(e) => confirmDelete(item.id, e)}
                        >
                          {isBusy ? "..." : "Delete"}
                        </button>
                        <button
                          type="button"
                          className="inline-btn"
                          disabled={isBusy}
                          onClick={cancelDelete}
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  );
                }

                return (
                  <div
                    key={item.id}
                    onClick={() => loadConversation(item.id)}
                    className={`recent-entry${isActive ? " is-active" : ""}`}
                    title={item.title}
                  >
                    <div className="recent-entry-main">
                      <img
                        className="themed-icon"
                        src={assets.message_icon}
                        alt=""
                      />
                      <p>{formatTitle(item.title)}</p>
                    </div>
                    <div className="recent-entry-actions">
                      <button
                        type="button"
                        className="entry-icon-btn"
                        onClick={(e) => startRename(item, e)}
                        disabled={isBusy}
                        aria-label={`Rename ${item.title}`}
                        title="Rename"
                      >
                        <EditIcon />
                      </button>
                      <button
                        type="button"
                        className="entry-icon-btn is-delete"
                        onClick={(e) => requestDelete(item, e)}
                        disabled={isBusy}
                        aria-label={`Delete ${item.title}`}
                        title="Delete"
                      >
                        <TrashIcon />
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        ) : null}
      </div>
      <div className="bottom">
        <div className="bottom-item recent-entry">
          <img className="themed-icon" src={assets.question_icon} alt="" />
          {extended ? <p>Help</p> : null}
        </div>
        <div className="bottom-item recent-entry">
          <img className="themed-icon" src={assets.history_icon} alt="" />
          {extended ? <p>Activity</p> : null}
        </div>
        <div className="settings-wrapper" ref={settingsRef}>
          {settingsOpen && (
            <ThemeMenu
              placement="sidebar"
              onSelect={() => setSettingsOpen(false)}
            />
          )}
          <button
            type="button"
            className={`bottom-item recent-entry settings-btn${
              settingsOpen ? " is-active" : ""
            }`}
            onClick={() => setSettingsOpen((prev) => !prev)}
            aria-haspopup="menu"
            aria-expanded={settingsOpen}
            aria-label="Settings and theme"
            title="Settings & Appearance"
          >
            <img className="themed-icon" src={assets.setting_icon} alt="" />
            {extended ? <p>Settings</p> : null}
          </button>
        </div>
      </div>
    </div>
  );
};

export default Sidebar;
