import type { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode, SelectHTMLAttributes, TableHTMLAttributes, TdHTMLAttributes, TextareaHTMLAttributes, ThHTMLAttributes } from "react";
import { ChevronDown, CircleAlert, CircleCheck, Info, TriangleAlert, type LucideIcon } from "lucide-react";
import { cn } from "../lib/cn";

const VARIANT = {
  secondary: "border-control bg-surface text-ink shadow-xs hover:bg-surface-hover",
  primary: "border-primary bg-primary text-on-primary shadow-xs hover:opacity-90",
  danger: "border-danger bg-danger text-on-danger shadow-xs hover:opacity-90",
  ghost: "border-transparent bg-transparent text-ink-muted hover:bg-surface-hover hover:text-ink",
} as const;

const SIZE = {
  sm: "h-control-sm px-2 text-[13px]",
  md: "h-control px-3 text-sm",
  lg: "h-control-lg px-4 text-sm",
  icon: "size-control p-0",
} as const;

export type ButtonVariant = keyof typeof VARIANT;
export type ButtonSize = keyof typeof SIZE;

/** Button look, for links that act like buttons. */
export const buttonCls = (variant: ButtonVariant = "secondary", size: ButtonSize = "md", extra?: string) =>
  cn(
    "inline-flex flex-none items-center justify-center gap-2 whitespace-nowrap rounded-md border font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50 [&_svg]:size-4 [&_svg]:shrink-0",
    VARIANT[variant],
    SIZE[size],
    extra,
  );

export function Button({ variant, size, className, type = "button", ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: ButtonVariant; size?: ButtonSize }) {
  return <button type={type} className={buttonCls(variant, size, className)} {...props} />;
}

// 16px text on phones: iOS zooms the page into any smaller input.
const control =
  "w-full min-w-0 rounded-md border border-control bg-surface px-3 text-base text-ink shadow-xs placeholder:text-ink-subtle focus:border-accent focus:outline-2 focus:outline-offset-0 focus:outline-accent disabled:cursor-not-allowed disabled:opacity-50 sm:text-sm";

export function Input({ className, ...props }: InputHTMLAttributes<HTMLInputElement>) {
  return <input className={cn(control, "h-control", className)} {...props} />;
}

export function Textarea({ className, ...props }: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea className={cn(control, "min-h-20 py-2", className)} {...props} />;
}

export function Select({ className, children, ...props }: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <span className={cn("relative block", className)}>
      <select className={cn(control, "h-control appearance-none pr-8")} {...props}>
        {children}
      </select>
      <ChevronDown aria-hidden="true" className="pointer-events-none absolute top-1/2 right-2.5 size-4 -translate-y-1/2 text-ink-subtle" />
    </span>
  );
}

export function Field({ label, help, className, children }: { label: string; help?: string; className?: string; children: ReactNode }) {
  return (
    <label className={cn("flex min-w-0 flex-col gap-1.5", className)}>
      <span className="text-xs font-medium text-ink">{label}</span>
      {children}
      {help && <span className="text-[13px] leading-[18px] text-ink-subtle">{help}</span>}
    </label>
  );
}

const TONE = {
  neutral: "bg-surface-subtle text-ink-muted",
  accent: "bg-accent-subtle text-accent-ink",
  success: "bg-success-subtle text-success",
  warning: "bg-warning-subtle text-warning",
  danger: "bg-danger-subtle text-danger",
} as const;

export function Badge({ tone = "neutral", dot, children }: { tone?: keyof typeof TONE; dot?: boolean; children: ReactNode }) {
  return (
    <span
      className={cn(
        "inline-flex h-[22px] items-center gap-1.5 rounded-sm px-2 text-xs font-medium whitespace-nowrap",
        TONE[tone],
        dot && "before:size-1.5 before:rounded-full before:bg-current before:content-['']",
      )}
    >
      {children}
    </span>
  );
}

export function Card({ className, children, ...props }: { className?: string; children: ReactNode; "aria-label"?: string }) {
  return (
    <section className={cn("rounded-lg border bg-surface", className)} {...props}>
      {children}
    </section>
  );
}

export function CardHeader({ title, description, action }: { title: ReactNode; description?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4 px-5 pt-4">
      <div className="min-w-0">
        <h2 className="text-base font-semibold tracking-[-0.01em]">{title}</h2>
        {description && <p className="mt-0.5 text-[13px] leading-[18px] text-ink-muted">{description}</p>}
      </div>
      {action && <div className="flex-none">{action}</div>}
    </div>
  );
}

/** Bordered list of rows. */
export function List({ children }: { children: ReactNode }) {
  return <ul className="divide-y divide-line overflow-hidden rounded-lg border bg-surface">{children}</ul>;
}

/** Scrolls sideways inside its own card on small screens, never the page. */
export function Table({ className, ...props }: TableHTMLAttributes<HTMLTableElement>) {
  return (
    <div className="overflow-x-auto rounded-lg border bg-surface">
      <table className={cn("w-full border-collapse text-sm", className)} {...props} />
    </div>
  );
}

export function TH({ className, ...props }: ThHTMLAttributes<HTMLTableCellElement>) {
  return <th className={cn("bg-surface-subtle px-3 py-2.5 text-xs font-medium whitespace-nowrap text-ink-muted first:pl-4 last:pr-4", className ?? "text-left")} {...props} />;
}

export function TD({ className, ...props }: TdHTMLAttributes<HTMLTableCellElement>) {
  return <td className={cn("px-3 py-3 align-middle tabular-nums first:pl-4 last:pr-4", className)} {...props} />;
}

const ALERT = {
  info: { box: "border bg-surface-subtle", icon: "text-ink-muted", Icon: Info },
  success: { box: "bg-success-subtle", icon: "text-success", Icon: CircleCheck },
  warning: { box: "bg-warning-subtle", icon: "text-warning", Icon: TriangleAlert },
  danger: { box: "bg-danger-subtle", icon: "text-danger", Icon: CircleAlert },
} as const;

/** Each tone has its own icon, so it reads without colour. */
export function Alert({ tone = "info", title, action, children }: { tone?: keyof typeof ALERT; title: ReactNode; action?: ReactNode; children?: ReactNode }) {
  const { box, icon, Icon } = ALERT[tone];
  return (
    <div role={tone === "danger" ? "alert" : "status"} className={cn("flex items-start gap-3 rounded-lg px-4 py-3", box)}>
      <Icon aria-hidden="true" className={cn("mt-0.5 size-4 flex-none", icon)} />
      <div className="min-w-0 flex-1">
        <p className="font-medium">{title}</p>
        {children && <div className="mt-0.5 text-[13px] leading-[18px] text-ink-muted">{children}</div>}
      </div>
      {action && <div className="flex-none">{action}</div>}
    </div>
  );
}

/** Error text beside a control, with an icon. */
export function ErrorText({ children }: { children: ReactNode }) {
  return (
    <p role="alert" className="flex items-start gap-1.5 text-[13px] leading-[18px] text-danger">
      <CircleAlert aria-hidden="true" className="mt-px size-4 flex-none" />
      {children}
    </p>
  );
}

/** What goes in this list and how to add the first one. */
export function EmptyState({ icon: Icon, title, children }: { icon: LucideIcon; title: string; children?: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-2 rounded-lg border border-dashed border-control bg-surface px-6 py-12 text-center">
      <div className="mb-2 grid size-10 place-items-center rounded-md border bg-surface-subtle text-ink-muted">
        <Icon aria-hidden="true" className="size-4" />
      </div>
      <p className="text-base font-semibold">{title}</p>
      {children && <p className="max-w-[380px] text-ink-muted">{children}</p>}
    </div>
  );
}

export function PageHeader({ title, description, actions }: { title: ReactNode; description?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-4">
      <div className="min-w-0">
        <h1 className="text-2xl font-semibold tracking-[-0.015em] [overflow-wrap:anywhere]">{title}</h1>
        {description && <p className="mt-1 max-w-[640px] text-ink-muted">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap gap-2 print:hidden">{actions}</div>}
    </div>
  );
}

export function SectionHeader({ title, description, actions }: { title: string; description?: string; actions?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-4">
      <div className="min-w-0">
        <h2 className="text-base font-semibold tracking-[-0.01em]">{title}</h2>
        {description && <p className="mt-0.5 max-w-[640px] text-ink-muted">{description}</p>}
      </div>
      {actions}
    </div>
  );
}

/** `value` is the share used, where 1 is full. */
export function Progress({ value, over, label }: { value: number; over?: boolean; label: string }) {
  const pct = Math.round(value * 100);
  return (
    <div className="h-1.5 overflow-hidden rounded-full bg-surface-hover" role="progressbar" aria-valuenow={Math.min(100, Math.max(0, pct))} aria-valuemin={0} aria-valuemax={100} aria-label={label}>
      <div className={cn("h-full rounded-full", over ? "bg-danger" : "bg-accent")} style={{ width: `${Math.min(100, Math.max(1, pct))}%` }} />
    </div>
  );
}
