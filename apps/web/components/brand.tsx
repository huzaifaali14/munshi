export function Mark({ className = "size-6" }: { className?: string }) {
  return (
    <span aria-hidden="true" className={`grid flex-none place-items-center rounded-sm bg-primary text-on-primary ${className}`}>
      <svg viewBox="0 0 32 32" fill="none" stroke="currentColor" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round" className="size-full">
        <path d="M9 23V9l7 8 7-8v14" />
      </svg>
    </span>
  );
}
