import { NextRequest, NextResponse } from "next/server";
import { verifyAlfredToken, alfredUnauthorized } from "@/lib/alfred-auth";
import { alfredError } from "@/lib/alfred-write";
import { alfredDateRange } from "@/lib/alfred-dates";
import { prisma } from "@/lib/prisma";

export async function GET(req: NextRequest) {
  if (!verifyAlfredToken(req)) return alfredUnauthorized();
  const range = alfredDateRange(req.nextUrl.searchParams.get("from"), req.nextUrl.searchParams.get("to"));
  if (range === null) return alfredError(400, "invalid_date", "Choose valid dates (YYYY-MM-DD).");
  try {
    const [coins, cash] = await prisma.$transaction([
      prisma.revenueEntry.findMany({where:{source:"COIN", ...(range?{date:range}:{})},select:{date:true,amount:true,collectionId:true,machineType:true,machine:{select:{type:true}}}}),
      prisma.coinChangerLog.findMany({where:range?{date:range}:{},select:{date:true,amount:true,collectionId:true}}),
    ]);
    type Group = { date:string; quartersCents:number; changerCents:number; coinRows:number; cashRows:number };
    const groups = new Map<string,Group>();
    function group(id:string,date:Date) {
      let g=groups.get(id);
      if(!g){g={date:date.toISOString().slice(0,10),quartersCents:0,changerCents:0,coinRows:0,cashRows:0};groups.set(id,g);}
      return g;
    }
    let unlinkedCoinRows=0, unlinkedCashRows=0;
    for(const coin of coins){
      const type=coin.machineType ?? coin.machine?.type;
      if(type!=="WASHER" && type!=="DRYER") {unlinkedCoinRows++;continue;}
      if(!coin.collectionId){unlinkedCoinRows++;continue;}
      const g=group(coin.collectionId,coin.date);g.quartersCents+=Math.round(Number(coin.amount)*100);g.coinRows++;
    }
    for(const row of cash){
      if(!row.collectionId){unlinkedCashRows++;continue;}
      const g=group(row.collectionId,row.date);g.changerCents+=Math.round(Number(row.amount)*100);g.cashRows++;
    }
    const all=Array.from(groups.values());
    const matched=all.filter(g=>g.coinRows>0&&g.cashRows>0);
    const quarters=matched.reduce((a,g)=>a+g.quartersCents,0), changer=matched.reduce((a,g)=>a+g.changerCents,0);
    return NextResponse.json({message:matched.length?"Comparison of linked washer/dryer quarter pulls and non-revenue changer cash.":"No linked collections with both amounts in this range.",
      matchedCollections:matched.length,quartersTotal:quarters/100,changerCashTotal:changer/100,
      averageQuartersMinusChanger:matched.length?Math.round((quarters-changer)/matched.length)/100:null,
      unmatchedCoinCollections:all.filter(g=>g.coinRows&&!g.cashRows).length,
      unmatchedChangerCollections:all.filter(g=>g.cashRows&&!g.coinRows).length,
      unlinkedCoinRows,unlinkedCashRows,
      collections:matched.sort((a,b)=>a.date.localeCompare(b.date)).map(g=>({date:g.date,quarters:g.quartersCents/100,changerCash:g.changerCents/100,difference:(g.quartersCents-g.changerCents)/100}))});
  } catch {
    return alfredError(500,"collection_read_failed","Could not read quarter and changer cash collections.");
  }
}
