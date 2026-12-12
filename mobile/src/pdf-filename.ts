const months = ["Ene", "Feb", "Mar", "Abr", "May", "Jun", "Jul", "Ago", "Sep", "Oct", "Nov", "Dic"];

function limitBytes(value: string, max: number) {
  let bytes = 0;
  let result = "";
  for (const character of value) {
    const point = character.codePointAt(0)!;
    const width = point < 0x80 ? 1 : point < 0x800 ? 2 : point < 0x10000 ? 3 : 4;
    if (bytes + width > max) break;
    result += character;
    bytes += width;
  }
  return result;
}

export function normalizePdfFilename(value: string, fallback = "Informe.pdf") {
  const safe = value.replace(/[/\\:*?"<>|#%\x00-\x1F\x7F]/g, " ").replace(/\s+/g, " ").trim();
  const basename = safe.replace(/(?:\.pdf\s*)+$/i, "").replace(/^[.\s]+|[.\s]+$/g, "");
  const trimmed = limitBytes(basename, 180).replace(/[.\s]+$/g, "");
  return trimmed ? `${trimmed}.pdf` : fallback;
}

export function defaultPdfFilename(contractor: string, date: string, title: string) {
  const [year, month, day] = date.split("-");
  const label = day && year && months[Number(month) - 1] ? `${day}${months[Number(month) - 1]}${year.slice(-2)}` : date;
  return normalizePdfFilename(`${contractor.trim() || "Contrata"}_${label}_${title.trim() || "Informe"}`);
}
