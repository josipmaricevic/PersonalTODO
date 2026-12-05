// A small, valid two-page text PDF, generated solely for browser verification.
export function exampleLabPdf() {
  const page = (content) =>
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 7 0 R >> >> /Contents ${content} 0 R >>`
  const stream = (text) => {
    const commands = `BT /F1 14 Tf 50 730 Td (${text}) Tj ET\n`
    return `<< /Length ${Buffer.byteLength(commands)} >>\nstream\n${commands}endstream`
  }
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Count 2 /Kids [3 0 R 5 0 R] >>',
    page(4),
    stream('Synthetic laboratory report - page one'),
    page(6),
    stream('Example marker result 4.1 U/L - page two'),
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'
  ]
  let doc = '%PDF-1.4\n',
    offsets = [0]
  for (const [i, obj] of objects.entries()) {
    offsets.push(Buffer.byteLength(doc))
    doc += `${i + 1} 0 obj\n${obj}\nendobj\n`
  }
  const xref = Buffer.byteLength(doc)
  doc +=
    `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n` +
    offsets
      .slice(1)
      .map((n) => String(n).padStart(10, '0') + ' 00000 n \n')
      .join('') +
    `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  return Buffer.from(doc)
}
