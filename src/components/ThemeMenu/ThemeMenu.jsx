import React, { useContext } from "react";
import { Context } from "../../Context/context";
import "./ThemeMenu.css";

export const SunIcon = () => (
  <svg
    width="16"
    height="16"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <circle cx="12" cy="12" r="4" />
    <path d="M12 2v2" />
    <path d="M12 20v2" />
    <path d="m4.93 4.93 1.41 1.41" />
    <path d="m17.66 17.66 1.41 1.41" />
    <path d="M2 12h2" />
    <path d="M20 12h2" />
    <path d="m6.34 17.66-1.41 1.41" />
    <path d="m19.07 4.93-1.41 1.41" />
  </svg>
);

export const MoonIcon = () => (
  <svg
    width="16"
    height="16"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
  </svg>
);

export const SystemIcon = () => (
  <svg
    width="16"
    height="16"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <rect width="20" height="14" x="2" y="3" rx="2" />
    <path d="M8 21h8" />
    <path d="M12 17v4" />
  </svg>
);

const CheckIcon = () => (
  <svg
    width="15"
    height="15"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2.5"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <polyline points="20 6 9 17 4 12" />
  </svg>
);

const THEME_OPTIONS = [
  { id: "light", label: "Light", Icon: SunIcon },
  { id: "dark", label: "Dark", Icon: MoonIcon },
  { id: "system", label: "System", Icon: SystemIcon },
];

const ThemeMenu = ({ placement = "sidebar", onSelect }) => {
  const { themePreference, setThemePreference } = useContext(Context);

  const handleChoose = (mode) => {
    setThemePreference(mode);
    if (onSelect) onSelect(mode);
  };

  return (
    <div
      className={`theme-menu theme-menu--${placement}`}
      role="menu"
      aria-label="Theme settings"
    >
      <p className="theme-menu-title">Appearance</p>
      {THEME_OPTIONS.map((option) => {
        const isActive = themePreference === option.id;
        const OptionIcon = option.Icon;
        return (
          <button
            key={option.id}
            type="button"
            role="menuitemradio"
            aria-checked={isActive}
            className={`theme-menu-item${isActive ? " is-active" : ""}`}
            onClick={() => handleChoose(option.id)}
          >
            <span className="theme-menu-item-left">
              <OptionIcon />
              <span>{option.label}</span>
            </span>
            {isActive && <CheckIcon />}
          </button>
        );
      })}
    </div>
  );
};

export default ThemeMenu;
