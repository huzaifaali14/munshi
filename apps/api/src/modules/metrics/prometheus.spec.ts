import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { HttpStats, renderMetrics } from "./prometheus";

describe("renderMetrics", () => {
  it("renders labelled and unlabelled series with help and type", () => {
    const text = renderMetrics([
      { name: "m_a", help: "A", type: "gauge", values: [{ value: 3 }] },
      { name: "m_b", help: "B", type: "counter", values: [{ labels: { status: 'we"ird\n' }, value: 2 }] },
    ]);
    assert.equal(text, '# HELP m_a A\n# TYPE m_a gauge\nm_a 3\n# HELP m_b B\n# TYPE m_b counter\nm_b{status="we\\"ird\\n"} 2\n');
  });

  it("never emits NaN", () => {
    assert.match(renderMetrics([{ name: "m", help: "x", type: "gauge", values: [{ value: NaN }] }]), /^m 0$/m);
  });
});

describe("HttpStats", () => {
  it("counts by method and status class and sums durations", () => {
    const s = new HttpStats();
    s.record("GET", 200, 10);
    s.record("GET", 204, 20);
    s.record("POST", 500, 30);
    const [counts, sum, count] = s.samples();
    assert.deepEqual(counts!.values, [
      { labels: { method: "GET", status: "2xx" }, value: 2 },
      { labels: { method: "POST", status: "5xx" }, value: 1 },
    ]);
    assert.equal(sum!.values[0]!.value, 60);
    assert.equal(count!.values[0]!.value, 3);
  });
});
