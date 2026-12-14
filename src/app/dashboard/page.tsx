import { serviceReceipts } from "@/lib/service-receipts";
import { moneySum } from "@/lib/money";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { TrafficActivityMeter } from "@/components/TrafficActivityMeter";
import { PhoneDashboardNotice } from "@/components/phone/PhoneNotifications";
import { Header } from "@/components/layout/Header";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { formatCurrency, formatDate } from "@/lib/utils";
import { DollarSign, WashingMachine, AlertTriangle, Zap, TrendingUp, Wrench, ShoppingBag } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { businessMonthRange, businessZone, revenueAverageRange, businessDayStart, type RevenueAveragePeriod } from "@/lib/business-calendar";
import { DailyRevenueCard, type DailyRevenueAverages } from "@/components/revenue/DailyRevenueCard";

async function getDailyRevenueAverages(now: Date): Promise<DailyRevenueAverages> {
  const setting = await prisma.setting.findUnique({ where: { key: "business.openDate" } });
  const opened = setting && /^\d{4}-\d{2}-\d{2}$/.test(setting.value) ? businessDayStart(setting.value) : null;
  const periods: RevenueAveragePeriod[] = ["week", "month", "quarter", "year"];
  const entries = await Promise.all(periods.map(async period => {
    const { range, days } = revenueAverageRange(period, now, opened);
    if (!days) return [period, { total: 0, days }] as const;
    const [revenue, cards, services] = await Promise.all([
      prisma.revenueEntry.aggregate({ where: { date: range, NOT: [{ id: { startsWith: "fascard-daily-" } }, { id: { startsWith: "fascard-period-" } }] }, _sum: { amount: true } }),
      prisma.cardDeposit.aggregate({ where: { postedDate: range }, _sum: { amount: true } }),
      prisma.wdfPayment.aggregate({ where: { voidedAt: null, createdAt: range }, _sum: { amountCents: true, salesTaxCents: true } }),
    ]);
    return [period, { total: moneySum([Number(revenue._sum.amount ?? 0), Number(cards._sum.amount ?? 0), ((services._sum.amountCents ?? 0) - (services._sum.salesTaxCents ?? 0)) / 100]), days }] as const;
  }));
  return Object.fromEntries(entries) as DailyRevenueAverages;
}

async function getDashboardData(now: Date) {
  const range = businessMonthRange(now);

  const [monthRevenue, postedCards, services, machineCount, outOfOrderCount, pendingMaintenance, recentRevenue, recentCards, recentServices, recentMaintenance, allProducts, latestUtility] =
    await Promise.all([
      prisma.revenueEntry.aggregate({
        where: { date: range, NOT: [{ id: { startsWith: "fascard-daily-" } }, { id: { startsWith: "fascard-period-" } }] },
        _sum: { amount: true },
      }),
      prisma.cardDeposit.aggregate({ where: { postedDate: range }, _sum: { amount: true } }),
      serviceReceipts(range),
      prisma.machine.count({ where: { status: { not: "RETIRED" } } }),
      prisma.machine.count({ where: { status: "OUT_OF_ORDER" } }),
      prisma.maintenanceLog.count({ where: { status: { in: ["SCHEDULED", "OVERDUE"] } } }),
      prisma.revenueEntry.findMany({
        where: { NOT: [{ id: { startsWith: "fascard-daily-" } }, { id: { startsWith: "fascard-period-" } }] },
        take: 5,
        orderBy: { date: "desc" },
        include: { machine: { select: { name: true } } },
      }),
      prisma.cardDeposit.findMany({ where: { postedDate: { not: null } }, orderBy: { postedDate: "desc" }, take: 5 }),
      serviceReceipts(),
      prisma.maintenanceLog.findMany({
        take: 5,
        orderBy: { date: "desc" },
        include: { machine: { select: { name: true } } },
      }),
      prisma.vendingProduct.findMany({ where: { active: true } }),
      prisma.utilityBill.findFirst({ orderBy: { billingPeriodEnd: "desc" } }),
    ]);

  const lowStockProducts = allProducts.filter((p) => p.currentStock <= p.minimumStock);

  return {
    monthRevenue: moneySum([Number(monthRevenue._sum.amount ?? 0), Number(postedCards._sum.amount ?? 0), ...services.map(p => p.amount)]),
    machineCount,
    outOfOrderCount,
    pendingMaintenance,
    recentRevenue: [...recentRevenue.map(r => ({ ...r, amount: Number(r.amount) })), ...recentCards.map(d => ({ id: d.id, date: d.postedDate!, amount: Number(d.amount), source: "FasCard", machine: null })), ...recentServices.map(p => ({ ...p, date: new Date(p.date), amount: Number(p.amount) }))].sort((a, b) => b.date.getTime() - a.date.getTime()).slice(0, 5),
    recentMaintenance,
    lowStockProducts,
    latestUtility,
  };
}

function StatCard({
  title,
  value,
  icon: Icon,
  sub,
  accent,
}: {
  title: string;
  value: string;
  icon: React.ElementType;
  sub?: string;
  accent?: "blue" | "green" | "red" | "yellow";
}) {
  const colors = {
    blue: "bg-blue-50 text-blue-600",
    green: "bg-green-50 text-green-600",
    red: "bg-red-50 text-red-600",
    yellow: "bg-yellow-50 text-yellow-700",
  };
  const color = colors[accent ?? "blue"];
  return (
    <Card>
      <CardContent className="p-5">
        <div className="flex items-center justify-between">
          <div>
            <p className="text-sm font-medium text-gray-500">{title}</p>
            <p className="text-2xl font-bold text-gray-900 mt-1">{value}</p>
            {sub && <p className="text-xs text-gray-400 mt-0.5">{sub}</p>}
          </div>
          <div className={`rounded-xl p-3 ${color}`}>
            <Icon className="h-5 w-5" />
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

export default async function DashboardPage() {
  const session = await getServerSession(authOptions);
  const now = new Date();
  const isOwner = (session?.user as { role?: string })?.role === "OWNER";
  const [data, averages] = await Promise.all([getDashboardData(now), isOwner ? getDailyRevenueAverages(now) : null]);

  return (
    <div>
      <Header
        title={`Welcome back, ${session?.user?.name}`}
        description={now.toLocaleDateString("en-US", {
          timeZone: businessZone, weekday: "long",
          month: "long",
          day: "numeric",
          year: "numeric",
        })}
      />
      <div className="p-6 space-y-6">
        <PhoneDashboardNotice />
        {isOwner && <TrafficActivityMeter />}
        {isOwner && (
          <div className="grid grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-4">
            <StatCard
              title="Revenue This Month"
              value={formatCurrency(data.monthRevenue)}
              icon={DollarSign}
              accent="green"
            />
            {averages && <DailyRevenueCard averages={averages} />}
            <StatCard
              title="Active Machines"
              value={`${data.machineCount - data.outOfOrderCount} / ${data.machineCount}`}
              icon={WashingMachine}
              sub={data.outOfOrderCount > 0 ? `${data.outOfOrderCount} out of order` : "All operational"}
              accent={data.outOfOrderCount > 0 ? "red" : "blue"}
            />
            <StatCard
              title="Pending Maintenance"
              value={String(data.pendingMaintenance)}
              icon={Wrench}
              accent={data.pendingMaintenance > 0 ? "yellow" : "blue"}
            />
            <StatCard
              title="Last Utility Bill"
              value={data.latestUtility ? formatCurrency(Number(data.latestUtility.cost)) : "—"}
              icon={Zap}
              sub={data.latestUtility ? data.latestUtility.type : "No bills recorded"}
              accent="blue"
            />
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {isOwner && (
            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="text-base flex items-center gap-2">
                  <TrendingUp className="h-4 w-4 text-green-600" />
                  Recent Revenue
                </CardTitle>
              </CardHeader>
              <CardContent>
                {data.recentRevenue.length === 0 ? (
                  <p className="text-sm text-gray-400 py-4 text-center">No revenue entries yet.</p>
                ) : (
                  <div className="space-y-2">
                    {data.recentRevenue.map((r) => (
                      <div key={r.id} className="flex items-center justify-between py-1.5 border-b border-gray-100 last:border-0">
                        <div>
                          <p className="text-sm font-medium">{r.machine?.name ?? r.source}</p>
                          <p className="text-xs text-gray-400">{formatDate(r.date)}</p>
                        </div>
                        <span className="text-sm font-semibold text-green-600">{formatCurrency(Number(r.amount))}</span>
                      </div>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>
          )}

          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-base flex items-center gap-2">
                <Wrench className="h-4 w-4 text-blue-600" />
                Recent Maintenance
              </CardTitle>
            </CardHeader>
            <CardContent>
              {data.recentMaintenance.length === 0 ? (
                <p className="text-sm text-gray-400 py-4 text-center">No maintenance logs yet.</p>
              ) : (
                <div className="space-y-2">
                  {data.recentMaintenance.map((m) => (
                    <div key={m.id} className="flex items-center justify-between py-1.5 border-b border-gray-100 last:border-0">
                      <div>
                        <p className="text-sm font-medium">
                          {m.machine?.name ?? "Building"} — {m.type}
                        </p>
                        <p className="text-xs text-gray-400">{formatDate(m.date)}</p>
                      </div>
                      <Badge
                        variant={
                          m.status === "COMPLETED" ? "success" : m.status === "OVERDUE" ? "destructive" : "warning"
                        }
                      >
                        {m.status}
                      </Badge>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>

          {isOwner && data.lowStockProducts.length > 0 && (
            <Card className="border-yellow-200 bg-yellow-50">
              <CardHeader className="pb-3">
                <CardTitle className="text-base flex items-center gap-2 text-yellow-800">
                  <ShoppingBag className="h-4 w-4" />
                  Low Vending Stock
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="space-y-2">
                  {data.lowStockProducts.map((p) => (
                    <div key={p.id} className="flex items-center justify-between">
                      <p className="text-sm text-yellow-900">{p.name}</p>
                      <Badge variant="warning">{p.currentStock} left</Badge>
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>
          )}

          {data.outOfOrderCount > 0 && (
            <Card className="border-red-200 bg-red-50">
              <CardHeader className="pb-3">
                <CardTitle className="text-base flex items-center gap-2 text-red-800">
                  <AlertTriangle className="h-4 w-4" />
                  Machines Out of Order
                </CardTitle>
              </CardHeader>
              <CardContent>
                <p className="text-sm text-red-700">
                  {data.outOfOrderCount} machine(s) currently out of order. Check the Equipment page.
                </p>
              </CardContent>
            </Card>
          )}
        </div>
      </div>
    </div>
  );
}
