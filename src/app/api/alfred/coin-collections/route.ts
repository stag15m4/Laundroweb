import { NextRequest, NextResponse } from "next/server";
import { verifyAlfredToken, alfredUnauthorized } from "@/lib/alfred-auth";
import { alfredError } from "@/lib/alfred-write";
import { alfredDateRange } from "@/lib/alfred-dates";
import { prisma } from "@/lib/prisma";
import { businessDay } from "@/lib/business-calendar";
import { isBusinessDate } from "@/lib/fascardReportPeriods";

export async function GET(req: NextRequest) {
  if (!verifyAlfredToken(req)) return alfredUnauthorized();
  const range = alfredDateRange(req.nextUrl.searchParams.get("from"), req.nextUrl.searchParams.get("to"));
  if (range === null) return alfredError(400, "invalid_date", "Choose valid dates (YYYY-MM-DD).");
  const baselineThrough = req.nextUrl.searchParams.get("baselineThrough");
  if (baselineThrough && !isBusinessDate(baselineThrough)) return alfredError(400,"invalid_baseline","Choose a valid baseline end date.");
  try {
    const [coins, cash] = await prisma.$transaction([
      prisma.revenueEntry.findMany({where:{source:"COIN", ...(range?{date:range}:{})},select:{date:true,amount:true,collectionId:true,machineType:true,collectedBy:true,machine:{select:{type:true}}}}),
      prisma.coinChangerLog.findMany({where:range?{date:range}:{},select:{date:true,amount:true,collectionId:true}}),
    ]);
    type Group = { date:string; quartersCents:number; changerCents:number; coinRows:number; cashRows:number; collectors:Set<string> };
    const groups = new Map<string,Group>();
    function group(id:string,date:Date) {
      let g=groups.get(id);
      if(!g){g={date:businessDay(date),quartersCents:0,changerCents:0,coinRows:0,cashRows:0,collectors:new Set()};groups.set(id,g);}
      return g;
    }
    let unlinkedCoinRows=0, unlinkedCashRows=0;
    for(const coin of coins){
      const type=coin.machineType ?? coin.machine?.type;
      if(type!=="WASHER" && type!=="DRYER") {unlinkedCoinRows++;continue;}
      if(!coin.collectionId){unlinkedCoinRows++;continue;}
      const g=group(coin.collectionId,coin.date);g.quartersCents+=Math.round(Number(coin.amount)*100);g.coinRows++;if(coin.collectedBy)g.collectors.add(coin.collectedBy);
    }
    for(const row of cash){
      if(!row.collectionId){unlinkedCashRows++;continue;}
      const g=group(row.collectionId,row.date);g.changerCents+=Math.round(Number(row.amount)*100);g.cashRows++;
    }
    const all=Array.from(groups.values());
    const matched=all.filter(g=>g.coinRows>0&&g.cashRows>0);
    const quarters=matched.reduce((a,g)=>a+g.quartersCents,0), changer=matched.reduce((a,g)=>a+g.changerCents,0);
    const today = businessDay();
    const dayBefore = (days:number) => {const d=new Date(today+"T12:00:00Z");d.setUTCDate(d.getUTCDate()-days);return d.toISOString().slice(0,10);};
    const summarize = (list:Group[]) => {
      const q=list.reduce((a,g)=>a+g.quartersCents,0), c=list.reduce((a,g)=>a+g.changerCents,0);
      return {count:list.length,quarters:q/100,changerCash:c/100,averageDifference:list.length?(q-c)/list.length/100:null,variancePercent:c>0?100*(q-c)/c:null};
    };
    const baseline = baselineThrough ? matched.filter(g=>g.date<=baselineThrough) : [];
    const recent = baselineThrough ? matched.filter(g=>g.date>baselineThrough) : [];
    const base = summarize(baseline), current = summarize(recent);
    const collectorNames = Array.from(new Set(matched.flatMap(g=>Array.from(g.collectors))));
    const byCollector = collectorNames.map(name=>({collector:name,...summarize(matched.filter(g=>g.collectors.size===1&&g.collectors.has(name)))}));
    const baselineReady = base.count>=10 && base.variancePercent!==null;
    const comparisonReady = baselineReady && current.count>=5 && current.variancePercent!==null;
    const shift = comparisonReady ? current.variancePercent!-base.variancePercent! : null;
    const review = shift!==null && Math.abs(shift)>=15;
    return NextResponse.json({message:matched.length?"Comparison of linked washer/dryer quarter pulls and non-revenue changer cash.":"No linked collections with both amounts in this range.",
      matchedCollections:matched.length, baselineThrough, baseline:base, postBaseline:current, baselineReady, comparisonReady, varianceShiftPercentagePoints:shift, status:!comparisonReady?"insufficient_evidence":review?"review":"within_threshold", reviewThresholdPercentagePoints:15, reviewNote:"Provisional screening threshold, not evidence of theft. Unlinked records excluded. Cycle and bank reconciliation are not verified by this report.", rolling7Days:summarize(matched.filter(g=>g.date>=dayBefore(6)&&g.date<=today)), rolling30Days:summarize(matched.filter(g=>g.date>=dayBefore(29)&&g.date<=today)), byCollector, unidentifiedCollections:matched.filter(g=>g.collectors.size!==1).length,quartersTotal:quarters/100,changerCashTotal:changer/100,
      averageQuartersMinusChanger:matched.length?Math.round((quarters-changer)/matched.length)/100:null,
      unmatchedCoinCollections:all.filter(g=>g.coinRows&&!g.cashRows).length,
      unmatchedChangerCollections:all.filter(g=>g.cashRows&&!g.coinRows).length,
      unlinkedCoinRows,unlinkedCashRows,
      collections:matched.sort((a,b)=>a.date.localeCompare(b.date)).map(g=>({date:g.date,quarters:g.quartersCents/100,changerCash:g.changerCents/100,difference:(g.quartersCents-g.changerCents)/100, collectors:Array.from(g.collectors)}))});
  } catch {
    return alfredError(500,"collection_read_failed","Could not read quarter and changer cash collections.");
  }
}
