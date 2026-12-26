import { formatCurrency, formatDate, formatDateTime } from "@/lib/utils";

export type RefundVoucherRequest = {
  id: string;
  machineLabel: string;
  customerName: string;
  customerPhone: string;
  customerEmail: string | null;
  customerAddress: string;
  issueDate: string;
  description: string;
  transactionAmount: string | number;
  amountRequested: string | number;
  status: "PENDING" | "APPROVED" | "DENIED" | "RESOLVED";
  reviewNotes: string | null;
  reviewedBy: string | null;
  reviewedAt: string | null;
};

/**
 * A one-page payout voucher for a refund that's already been decided --
 * meant to go in the envelope with the cash itself, whether the owner hands
 * it over in person or leaves it for an attendant to give out later. It
 * leads with the amount (what whoever's handing over the envelope actually
 * needs at a glance) and ends with a signature line, since cash changing
 * hands on someone else's say-so is exactly the kind of thing that should
 * leave a paper trail.
 */
export async function buildRefundVoucherPdf(request: RefundVoucherRequest, storeName = "Clinton Laundry Works") {
  const { jsPDF } = await import("jspdf");
  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "letter" });
  const width = doc.internal.pageSize.getWidth();
  const margin = 18;
  let y = 20;

  doc.setFont("helvetica", "bold");
  doc.setFontSize(20);
  doc.text("Refund Voucher", margin, y);
  doc.setFontSize(11);
  doc.setTextColor(100);
  doc.setFont("helvetica", "normal");
  doc.text(storeName, width - margin, y - 5, { align: "right" });
  doc.text(`Request #${request.id.slice(-8)}`, width - margin, y, { align: "right" });
  doc.setTextColor(0);
  y += 6;
  doc.setDrawColor(200);
  doc.line(margin, y, width - margin, y);
  y += 10;

  const statusLabel = request.status === "RESOLVED" ? "APPROVED \u2014 RESOLVED" : "APPROVED";
  doc.setFont("helvetica", "bold");
  doc.setFontSize(10);
  doc.setTextColor(22, 163, 74);
  doc.text(statusLabel, margin, y);
  doc.setTextColor(0);
  y += 10;

  // ── The number that matters most, up front and large ────────────────────
  doc.setFont("helvetica", "normal");
  doc.setFontSize(11);
  doc.setTextColor(100);
  doc.text("Amount to pay", margin, y);
  doc.setTextColor(0);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(30);
  doc.text(formatCurrency(request.amountRequested), margin, y + 12);
  y += 20;
  doc.setFont("helvetica", "normal");
  doc.setFontSize(9);
  doc.setTextColor(120);
  doc.text(`(${formatCurrency(request.transactionAmount)} was originally paid into the machine)`, margin, y);
  doc.setTextColor(0);
  y += 10;
  doc.setDrawColor(200);
  doc.line(margin, y, width - margin, y);
  y += 10;

  const field = (label: string, value: string) => {
    doc.setFont("helvetica", "bold");
    doc.setFontSize(9);
    doc.setTextColor(100);
    doc.text(label.toUpperCase(), margin, y);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(11);
    doc.setTextColor(0);
    const lines = doc.splitTextToSize(value, width - margin * 2);
    doc.text(lines, margin, y + 5);
    y += 5 + lines.length * 5 + 4;
  };

  field("Pay to", request.customerName);
  field(
    "Contact",
    [request.customerPhone, request.customerEmail].filter(Boolean).join(" \u00b7 ")
  );
  field("Address", request.customerAddress);
  field("Machine / unit", `${request.machineLabel} \u2014 issue reported ${formatDate(request.issueDate)}`);
  field("Reason", request.description);
  field(
    "Approved by",
    `${request.reviewedBy ?? "\u2014"}${request.reviewedAt ? ` on ${formatDateTime(request.reviewedAt)}` : ""}`
  );
  if (request.reviewNotes) field("Review notes", request.reviewNotes);

  y += 2;
  doc.setDrawColor(200);
  doc.line(margin, y, width - margin, y);
  y += 10;

  doc.setFont("helvetica", "italic");
  doc.setFontSize(9);
  doc.setTextColor(100);
  const instructions = doc.splitTextToSize(
    "If you're handing this envelope to the customer directly: confirm their name matches the one above before paying out. " +
      "If you're an attendant handling this on the owner's behalf: verify the customer's identity, hand over the cash amount " +
      "shown above, and have them sign and date below to confirm receipt.",
    width - margin * 2
  );
  doc.text(instructions, margin, y);
  y += instructions.length * 4.5 + 10;
  doc.setTextColor(0);

  const pageHeight = doc.internal.pageSize.getHeight();
  const sigY = Math.max(y, pageHeight - 45);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(10);
  const sigLineWidth = (width - margin * 2 - 10) / 2;
  doc.line(margin, sigY, margin + sigLineWidth, sigY);
  doc.text("Customer signature", margin, sigY + 5);
  doc.line(margin + sigLineWidth + 10, sigY, width - margin, sigY);
  doc.text("Date", margin + sigLineWidth + 10, sigY + 5);

  doc.setFontSize(8);
  doc.setTextColor(150);
  const generated = new Date().toLocaleString("en-US", { year: "numeric", month: "long", day: "numeric", hour: "numeric", minute: "2-digit" });
  doc.text(`Generated ${generated} \u00b7 Request #${request.id.slice(-8)}`, margin, pageHeight - 10);

  doc.save(`refund-voucher-${request.customerName.replace(/[^\w-]+/g, "-").toLowerCase()}-${request.id.slice(-8)}.pdf`);
}
