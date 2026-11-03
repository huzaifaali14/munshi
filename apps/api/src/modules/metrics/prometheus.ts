export interface Sample {
  name: string;
  help: string;
  type: "gauge" | "counter";
  /** One entry per label set; an empty label object means an unlabelled series. */
  values: Array<{ labels?: Record<string, string>; value: number }>;
}

const escapeLabel = (v: string) => v.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, "\\n");

/** Prometheus text exposition format 0.0.4. */
export function renderMetrics(samples: Sample[]): string {
  const lines: string[] = [];
  for (const s of samples) {
    lines.push(`# HELP ${s.name} ${s.help}`, `# TYPE ${s.name} ${s.type}`);
    for (const { labels, value } of s.values) {
      const l = labels && Object.keys(labels).length ? `{${Object.entries(labels).map(([k, v]) => `${k}="${escapeLabel(v)}"`).join(",")}}` : "";
      lines.push(`${s.name}${l} ${Number.isFinite(value) ? value : 0}`);
    }
  }
  return `${lines.join("\n")}\n`;
}

/** In-process request counters. They reset on restart, which Prometheus handles as a counter reset. */
export class HttpStats {
  private readonly counts = new Map<string, number>();
  private durationMs = 0;
  private total = 0;

  record(method: string, status: number, ms: number) {
    const key = `${method}|${Math.floor(status / 100)}xx`;
    this.counts.set(key, (this.counts.get(key) ?? 0) + 1);
    this.durationMs += ms;
    this.total += 1;
  }

  samples(): Sample[] {
    return [
      {
        name: "munshi_http_requests_total",
        help: "HTTP requests handled by this instance",
        type: "counter",
        values: [...this.counts].map(([key, value]) => {
          const [method, status] = key.split("|") as [string, string];
          return { labels: { method, status }, value };
        }),
      },
      { name: "munshi_http_request_duration_ms_sum", help: "Total time spent handling HTTP requests, in milliseconds", type: "counter", values: [{ value: Math.round(this.durationMs) }] },
      { name: "munshi_http_request_duration_ms_count", help: "Requests counted in the duration sum", type: "counter", values: [{ value: this.total }] },
    ];
  }
}
