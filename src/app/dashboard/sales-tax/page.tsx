import { getServerSession } from "next-auth";
import { redirect } from "next/navigation";
import { authOptions } from "@/lib/auth";
import { SalesTaxWorksheet } from "./worksheet";

export default async function SalesTaxPage() {
  const session = await getServerSession(authOptions);
  if (!session || (session.user as { role?: string }).role !== "OWNER") redirect("/dashboard");
  return <SalesTaxWorksheet />;
}
