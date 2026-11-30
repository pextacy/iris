import type { ButtonHTMLAttributes, HTMLAttributes, ReactNode } from "react";

type Variant = "default" | "primary" | "danger" | "ghost";

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  size?: "md" | "lg";
  block?: boolean;
}

export function Button({ variant = "default", size = "md", block, className, type = "button", ...rest }: ButtonProps) {
  const cls = [
    "btn",
    variant !== "default" ? `btn-${variant}` : "",
    size === "lg" ? "btn-lg" : "",
    block ? "btn-block" : "",
    className ?? "",
  ]
    .filter(Boolean)
    .join(" ");
  return <button type={type} className={cls} {...rest} />;
}

export function Card({ className, ...rest }: HTMLAttributes<HTMLElement>) {
  return <section className={["card", className ?? ""].filter(Boolean).join(" ")} {...rest} />;
}

export function Stack({ className, ...rest }: HTMLAttributes<HTMLDivElement>) {
  return <div className={["stack", className ?? ""].filter(Boolean).join(" ")} {...rest} />;
}

export function Row({ className, ...rest }: HTMLAttributes<HTMLDivElement>) {
  return <div className={["row", className ?? ""].filter(Boolean).join(" ")} {...rest} />;
}

/** Page title row with optional trailing content (badges, actions). */
export function PageHeader({ title, children }: { title: ReactNode; children?: ReactNode }) {
  return (
    <header className="page-header">
      <h1>{title}</h1>
      {children ? <div className="row">{children}</div> : null}
    </header>
  );
}

export function Progress({ value, label }: { value: number; label: string }) {
  const pct = Math.max(0, Math.min(1, value)) * 100;
  return (
    <div className="progress" role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(pct)}>
      <span style={{ width: `${pct}%` }} />
    </div>
  );
}
