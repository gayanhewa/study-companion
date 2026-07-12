import PDFDocument from "pdfkit";
import fs from "node:fs";

export function makeFixturePdf(path: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ autoFirstPage: false });
    const out = fs.createWriteStream(path);
    doc.pipe(out);
    doc.addPage();
    doc.fontSize(20).text("Chapter 8: Distributed Locks", 72, 72);
    doc.fontSize(12).text(
      "A fencing token prevents a stale lock holder from corrupting data. " +
        "The lock service issues a monotonically increasing number.",
      72, 120
    );
    doc.addPage();
    doc.fontSize(20).text("Chapter 9: Consensus", 72, 72);
    doc.fontSize(12).text("Paxos and Raft achieve agreement among nodes.", 72, 120);
    const o = doc.outline;
    o.addItem("Chapter 8: Distributed Locks");
    o.addItem("Chapter 9: Consensus");
    doc.end();
    out.on("finish", () => resolve());
    out.on("error", reject);
  });
}
