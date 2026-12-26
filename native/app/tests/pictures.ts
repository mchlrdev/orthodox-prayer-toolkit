/** Small vector pictures for the print tests. */

export const SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="300" height="200" viewBox="0 0 300 200">
<rect width="300" height="200" rx="20" fill="#2f6f8f"/><circle cx="150" cy="100" r="60" fill="#f2c94c"/>
<text x="150" y="112" font-family="Helvetica" font-size="34" text-anchor="middle" fill="#1a1a1a">SVG</text></svg>`;

/** One page of 300 × 200 pt: a red frame, a gold bar and the word PDF. */
export function pdf(): string {
  const content = "0.55 0.16 0.26 RG 8 w 10 10 280 180 re S 0.95 0.79 0.30 rg 40 40 220 30 re f BT /F1 64 Tf 80 110 Td (PDF) Tj ET";
  const objects = [
    "<</Type/Catalog/Pages 2 0 R>>",
    "<</Type/Pages/Kids[3 0 R]/Count 1>>",
    "<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 200]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>",
    `<</Length ${content.length}>>\nstream\n${content}\nendstream`,
    "<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>",
  ];
  let out = "%PDF-1.7\n";
  const offsets = objects.map((body, i) => {
    const at = out.length;
    out += `${i + 1} 0 obj\n${body}\nendobj\n`;
    return at;
  });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  out += offsets.map((at) => `${String(at).padStart(10, "0")} 00000 n \n`).join("");
  return `${out}trailer\n<</Size ${objects.length + 1}/Root 1 0 R>>\nstartxref\n${xref}\n%%EOF\n`;
}
