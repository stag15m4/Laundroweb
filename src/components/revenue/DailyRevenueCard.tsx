"use client";

import { useState } from "react";
import { TrendingUp } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { formatCurrency } from "@/lib/utils";
import type { RevenueAveragePeriod } from "@/lib/business-calendar";

export type DailyRevenueAverages = Record<RevenueAveragePeriod, { total: number; days: number }>;

export function DailyRevenueCard({ averages }: { averages: DailyRevenueAverages }) {
  const [period, setPeriod] = useState<RevenueAveragePeriod>("month");
  const { total, days } = averages[period];
  return (
    <Card>
      <CardContent className="p-5">
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <p className="text-sm font-medium text-gray-500">Avg. Daily Revenue</p>
            <p className="text-2xl font-bold text-gray-900 mt-1">{days ? formatCurrency(total / days) : "—"}</p>
          </div>
          <div className="hidden sm:block rounded-xl p-3 bg-green-50 text-green-600">
            <TrendingUp className="h-5 w-5" />
          </div>
        </div>
        <select aria-label="Average daily revenue period" value={period} onChange={e => setPeriod(e.target.value as RevenueAveragePeriod)} className="mt-2 w-full rounded border border-gray-200 bg-white px-2 py-1 text-sm text-gray-700">
          <option value="week">Week to date</option>
          <option value="month">Month to date</option>
          <option value="quarter">Quarter to date</option>
          <option value="year">Year to date</option>
        </select>
        <p className="text-xs text-gray-500 mt-1">{days ? `${formatCurrency(total)} over ${days} ${days === 1 ? "day" : "days"}` : "Not yet open"}</p>
      </CardContent>
    </Card>
  );
}
