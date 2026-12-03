export default function Loading() {
  return (
    <div role="status" aria-label="Loading" className="animate-pulse space-y-6">
      <div className="h-8 w-40 rounded-md bg-surface-hover" />
      <div className="h-28 rounded-lg border bg-surface" />
      <div className="h-64 rounded-lg border bg-surface" />
    </div>
  );
}
