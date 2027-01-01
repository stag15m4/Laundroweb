import { businessDay } from "./business-calendar";
import { UTILITY_ANOMALY_PERCENT, UTILITY_WATCH_PERCENT, type UtilityPoint, type UtilitySeries, type UsageComparison } from "./utility-analytics";

const DAY = 86_400_000;
const elapsed = (a: string, b: string) => (Date.parse(a) - Date.parse(b)) / DAY;
const full = (p: UtilityPoint) => p.days >= 20 && p.days <= 45;
const closeTo = (p: number, base: number) => base > 0 && p >= base * 0.8 && p < base * 1.1;
const stablePair = (a: UtilityPoint, b: UtilityPoint) =>
  a.daily > 0 && b.daily > 0 && Math.max(a.daily, b.daily) <= Math.min(a.daily, b.daily) * 1.2 &&
  elapsed(b.start, a.end) <= 7;

export const UTILITY_REVIEW_DECISIONS = ["NORMAL", "REPAIRED", "EXCLUDE", "REOPEN"] as const;
export type UtilityReviewDecision = typeof UTILITY_REVIEW_DECISIONS[number];
export type UtilityReview = {
  billId: string; version: string; decision: string; note: string | null;
  createdAt: string; id: string;
};
export type UsageFinding = {
  first: UtilityPoint; latest: UtilityPoint; baselineDaily: number; baselineCount: number;
  severity: "watch" | "investigate";
  status: "open" | "normalized" | "reviewed";
  closedBy?: UtilityPoint; review?: UtilityReview;
};
type AdaptiveComparison = Omit<UsageComparison, "suspectWater" | "watchWater">;
export type UtilityEvaluation = {
  comparison: AdaptiveComparison | null;
  findings: UsageFinding[];
  current: UsageFinding | null;
  latestReview: UtilityReview | null;
  // No fresh, complete evidence for an established finding is not an all-clear.
  needsBill: boolean;
  baselineReady: boolean;
};

export function reviewForPoint(point: UtilityPoint, reviews: UtilityReview[]): UtilityReview | null {
  return reviews.filter(r => r.billId === point.id && r.version === point.version)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id))[0] ?? null;
}

function compare(p: UtilityPoint, baseline: UtilityPoint[], today: string): AdaptiveComparison {
  const totalDays = baseline.reduce((s, q) => s + q.days, 0);
  const total = baseline.reduce((s, q) => s + q.amount, 0);
  const daily = totalDays ? total / totalDays : null;
  const delta = daily && daily > 0 ? 100 * (p.daily / daily - 1) : null;
  const receipts = baseline.every(q => q.receipts !== null)
    ? baseline.reduce((s, q) => s + (q.receipts ?? 0), 0) : 0;
  const intensity = receipts > 0 ? total * 100 / receipts : null;
  return { latest: p, baselineCount: baseline.length, baselineDaily: daily, deltaPercent: delta,
    excessDaily: daily === null ? null : Math.max(0, p.daily - daily),
    intensityDeltaPercent: intensity && p.per100 !== null ? 100 * (p.per100 / intensity - 1) : null,
    stale: elapsed(today, p.end) > 45 };
}

/**
 * Replay complete bill history and owner decisions. Two consistent complete
 * periods establish the initial baseline; a reviewed normal bill can seed it
 * immediately. Suspicious periods cannot train the baseline. Close an episode
 * on a later full bill returning to its frozen normal range, or owner review.
 * Derived automatic resolutions are replayable (bill corrections can change
 * the evidence); human decisions are durable and tied to the reviewed version.
 */
export function evaluateUtility(series: UtilitySeries, reviews: UtilityReview[] = [], today = businessDay()): UtilityEvaluation {
  const findings: UsageFinding[] = [];
  let trusted: UtilityPoint[] = [];
  let candidate: UtilityPoint | null = null;
  let established = false;
  let open: UsageFinding | null = null;
  let frozen: UtilityPoint[] = [];
  let comparison: AdaptiveComparison | null = null;
  let latestReview: UtilityReview | null = null;
  const points = series.points.filter(p => p.end <= today).sort((a, b) => a.end.localeCompare(b.end));

  for (const p of points) {
    const review = reviewForPoint(p, reviews);
    latestReview = review;
    if (!open) {
      trusted = trusted.filter(q => elapsed(p.start, q.end) <= 120).slice(-3);
      if (!trusted.length) established = false;
    }
    const prior = open ? frozen : established ? trusted : [];
    const c = compare(p, prior, today);
    comparison = c;
    const manuallyClosed = review && ["NORMAL", "REPAIRED", "EXCLUDE"].includes(review.decision);
    const eligible = full(p);
    const elevated = eligible && c.deltaPercent !== null && c.deltaPercent >= UTILITY_WATCH_PERCENT - 1e-9;
    if (elevated && !open && c.baselineDaily !== null) {
      frozen = [...prior];
      open = { first: p, latest: p, baselineDaily: c.baselineDaily, baselineCount: c.baselineCount,
        severity: c.deltaPercent! >= UTILITY_ANOMALY_PERCENT - 1e-9 ? "investigate" : "watch", status: "open" };
      findings.push(open);
    } else if (open && elevated) {
      open.latest = p;
      if (c.deltaPercent! >= UTILITY_ANOMALY_PERCENT - 1e-9) open.severity = "investigate";
    }

    if (manuallyClosed) {
      if (open) {
        open.status = "reviewed";
        open.closedBy = p;
        open.review = review;
        open = null;
        frozen = [];
      }
      candidate = null;
      if (review.decision === "NORMAL" && eligible && p.daily > 0) {
        // Explicit acknowledgement of a new operating norm, not a silent
        // acceptance of a sustained unexplained increase.
        trusted = [p];
        established = true;
      }
      // Repair/exclusion are not evidence of normal consumption.
      continue;
    }

    if (open) {
      if (eligible && closeTo(p.daily, open.baselineDaily) && review?.decision !== "REOPEN") {
        open.status = "normalized";
        open.closedBy = p;
        open = null;
        frozen = [];
        trusted = [...trusted, p].slice(-3);
      }
      continue;
    }

    if (!eligible || p.daily <= 0) { candidate = null; continue; }
    if (!established) {
      if (candidate && stablePair(candidate, p)) {
        trusted = [candidate, p];
        established = true;
      }
      candidate = p;
    } else if (c.baselineDaily !== null && closeTo(p.daily, c.baselineDaily)) {
      trusted = [...trusted, p].slice(-3);
    }
  }

  const latest = comparison?.latest;
  const needsBill = !!latest && (comparison!.stale || !full(latest) ||
    series.latestExcluded || (!!open && latest.id !== open.latest.id));
  // Historical/ambiguous evidence remains in the investigation log, not the
  // active alert banner. Do not claim that it has been fixed or dismissed.
  const current = open && !needsBill ? open : null;
  return { comparison, findings, current, latestReview, needsBill, baselineReady: established };
}
