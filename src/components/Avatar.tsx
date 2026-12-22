import type { CSSProperties } from "react";

interface AvatarProps {
  emoji: string;
  name: string;
  accent?: string;
  size?: "xs" | "sm" | "md" | "lg";
  className?: string;
}

export function Avatar({ emoji, name, accent = "#c8f85a", size = "md", className = "" }: AvatarProps) {
  const style = {
    "--avatar-accent": accent,
    background: `linear-gradient(150deg, ${accent}38, ${accent}0d)`,
    borderColor: `${accent}66`,
    boxShadow: `inset 0 1px 0 ${accent}30, 0 6px 18px -12px ${accent}`
  } as CSSProperties;
  return (
    <span className={`avatar avatar-${size} ${className}`.trim()} style={style} title={name} aria-label={name}>
      <span aria-hidden="true">{emoji}</span>
    </span>
  );
}

export function UserAvatar({ size = "md" }: { size?: "xs" | "sm" | "md" | "lg" }) {
  return (
    <span className={`avatar avatar-${size} avatar-user`} aria-label="You">
      <span aria-hidden="true">◇</span>
    </span>
  );
}
