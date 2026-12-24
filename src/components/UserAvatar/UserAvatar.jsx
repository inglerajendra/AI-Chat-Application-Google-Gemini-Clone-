import React, { useState } from "react";
import "./UserAvatar.css";

const DefaultUserIcon = () => (
  <svg
    className="user-avatar-fallback-icon"
    viewBox="0 0 24 24"
    fill="currentColor"
    aria-hidden="true"
  >
    <path d="M12 12a4.5 4.5 0 1 0 0-9 4.5 4.5 0 0 0 0 9zm0 2c-4.42 0-8 2.24-8 5v1a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-1c0-2.76-3.58-5-8-5z" />
  </svg>
);

/**
 * Reusable, authentication-ready user avatar.
 * Pass `user={{ photoURL, displayName }}` (e.g., from Google OAuth) or `photoURL`
 * to display a profile photo; automatically falls back to a default user icon.
 */
const UserAvatar = ({
  user = null,
  photoURL = null,
  alt,
  size = 40,
  className = "",
}) => {
  const [failedSrc, setFailedSrc] = useState(null);

  const resolvedSrc =
    (typeof photoURL === "string" && photoURL.trim()) ||
    (typeof user?.photoURL === "string" && user.photoURL.trim()) ||
    "";

  const showImage = Boolean(resolvedSrc) && failedSrc !== resolvedSrc;
  const resolvedAlt = alt || user?.displayName || "User avatar";
  const dimensionStyle = { width: size, height: size };

  return (
    <span
      className={`user-avatar${showImage ? " has-image" : ""}${
        className ? ` ${className}` : ""
      }`}
      style={dimensionStyle}
    >
      {showImage ? (
        <img
          src={resolvedSrc}
          alt={resolvedAlt}
          className="user-avatar-img"
          referrerPolicy="no-referrer"
          onError={() => setFailedSrc(resolvedSrc)}
        />
      ) : (
        <DefaultUserIcon />
      )}
    </span>
  );
};

export default UserAvatar;
