import type { Draft } from "./model";

export function reportEmail(report: Pick<Draft, "contractor" | "author" | "penalties">) {
  const singleLine = (value: string) => value.trim().replace(/\s+/g, " ");
  const contractor = singleLine(report.contractor.name);
  const penalties = (report.penalties ?? []).map(({ code, description }) => `- ${code}: ${description.trim()}`);
  const body = [
    "Saludos:",
    `Estimados señores de ${contractor}:`,
    "Se adjunta un informe sobre las observaciones encontradas. Se les exige tomar acción de inmediato; "
      + "de lo contrario, se procederá con la penalización correspondiente. Si ya se aplicó una penalidad, "
      + "se elevará su nivel de gravedad.",
    ...(penalties.length ? [`Penalidades del informe:\n${penalties.join("\n")}`] : []),
    `Atte.\n${singleLine(report.author)}`,
  ].join("\n\n");
  return { subject: `Informe de Campo ${contractor}`, body };
}

export function toggleEmailRecipient(current: ReadonlySet<string>, email: string) {
  const next = new Set(current);
  if (next.has(email)) next.delete(email);
  else next.add(email);
  return next;
}

export function selectedEmailRecipients(available: readonly string[], selection: ReadonlySet<string> | null) {
  // A sync may remove addresses while the dialog is open. Never add new contacts silently.
  return available.filter(email => selection?.has(email));
}
