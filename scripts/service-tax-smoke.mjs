import { randomUUID } from "node:crypto";
import { saveTestLocation } from "./geolocation-fixture.mjs";
export async function serviceTaxSmoke({base,ownerHeaders,staffHeaders,check}) {
  console.log("\nService sales tax activation and cash reconciliation:");
  async function post(path, body, headers = ownerHeaders) {
    const res = await fetch(base + path, { method:"POST", headers, body:JSON.stringify(body) });
    return { status:res.status, ...await res.json() };
  }
  const wdf = (body,headers) => post("/api/wdf",body,headers);
  const read = async (path,headers=ownerHeaders) => (await fetch(base+path,{headers})).json();
  const config = await read("/api/wdf/tax-config");
  check("tax configuration is initially inactive", config.active === false);
  const activate = { effectiveDate: config.today, expectedDate: config.effectiveDate, confirmed:true };
  check("staff cannot activate tax collection",(await post("/api/wdf/tax-config",activate,staffHeaders)).status===403);
  check("generic settings cannot bypass activation",(await post("/api/settings",{key:"salesTax.serviceEffectiveDate",value:config.today},staffHeaders)).status===403);
  const customer = (await wdf({action:"customer.create",name:"CI taxed customer "+randomUUID()})).customer;
  const request = { action:"order.create",requestKey:randomUUID(),customerId:customer.id,weightHundredths:2000,lines:[],fulfillment:"PICKUP" };
  const old = (await wdf(request,staffHeaders)).order;
  check("old invoice remains untaxed",old?.totalCents===4000 && old?.taxRateBps===null);
  check("owner activation requires explicit confirmation",(await post("/api/wdf/tax-config",{...activate,confirmed:false})).status===400);
  check("owner activates collection",(await post("/api/wdf/tax-config",activate)).active===true);
  check("active tax forces a fresh price preview",(await wdf({...request,requestKey:randomUUID()},staffHeaders)).status===409);
  const order = (await wdf({...request,requestKey:randomUUID(),expectedTaxCents:280},staffHeaders)).order;
  check("pickup invoice adds 7 percent tax",order?.totalCents===4280 && order.salesTaxCents===280 && order.taxRateBps===700);
  check("activation never reprices old invoice",(await read("/api/wdf?orderId="+old.id)).order.totalCents===4000);
  const before = await read("/api/cash/summary");
  const payment = { action:"payment.create",orderId:order.id,kind:"PAYMENT",method:"CASH" };
  const p1 = await wdf({...payment,requestKey:randomUUID(),amountCents:1000},staffHeaders);
  const p2 = await wdf({...payment,requestKey:randomUUID(),amountCents:3280},staffHeaders);
  check("partial collections allocate remaining tax exactly",p1.order?.balanceCents===3280 && p2.order?.balanceCents===0 && p2.order.payments.reduce((s,p)=>s+p.salesTaxCents,0)===280);
  const refund = await wdf({...payment,kind:"REFUND",requestKey:randomUUID(),amountCents:1070,reason:"CI partial refund"});
  check("refund reverses its tax share",refund.order?.payments.some(p=>p.amountCents===-1070&&p.salesTaxCents===-70));
  const after = await read("/api/cash/summary");
  check("cash on hand includes actual tax collected",Math.round((after.cashOnHand-before.cashOnHand)*100)===3210);
  const ids = new Set(refund.order.payments.map(p=>"service-"+p.id));
  const service = (await read("/api/revenue/service-receipts")).filter(p=>ids.has(p.id));
  check("revenue excludes collected tax, while gross remains auditable",Math.round(service.reduce((s,p)=>s+Number(p.amount),0)*100)===3000 && Math.round(service.reduce((s,p)=>s+Number(p.salesTax),0)*100)===210);
  const located = await saveTestLocation({base,headers:ownerHeaders,customer,location:{inputAddress:"100 Test St, Smithfield, NC",matchedAddress:"100 TEST ST, SMITHFIELD, NC",latitude:35.5,longitude:-78.3,county:"Johnston County",countyFips:"37101",state:"NC",source:"US_CENSUS",lookedUpAt:new Date().toISOString()}});
  const delivery = (await wdf({...request,requestKey:randomUUID(),fulfillment:"DELIVERY",customerVersion:located.version,expectedTaxCents:270},staffHeaders)).order;
  check("delivery uses verified destination county",delivery?.totalCents===4270 && delivery.taxRateBps===675);
  const plan = (await wdf({action:"linen.plan",customerId:customer.id,itemName:"Towels",towelsPerExchange:100,bagsPerExchange:1,weeklyFeeCents:3500,exchangeDay:1,towelGrams:50,bagTareGrams:100,active:true})).plan;
  const bill = await wdf({action:"linen.bill",customerId:customer.id,version:plan.version,weekStart:"2026-12-14",expectedTaxCents:236},staffHeaders);
  const invoice = (await read("/api/wdf?orderId="+bill.orderId)).order;
  check("linen bill snapshots agreed price plus destination tax",invoice?.totalCents===3736 && invoice.salesTaxCents===236);
  check("staff cannot access owner tax report",(await fetch(base+"/api/revenue/sales-tax?month=2026-12&frequency=month",{headers:staffHeaders})).status===403);
}
