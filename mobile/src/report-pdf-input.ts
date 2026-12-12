import type { Draft } from "./model";

export function reportPdfInput(draft: Draft, dateLabel: string, uriForPhoto: (file: string) => string) {
  const singleLine = (text: string) => text.trim().replace(/\s+/g, " ");
  const details = [
    ["CONTRATA", draft.contractor.name], ["DEPARTAMENTO", draft.department.name],
    ["FECHA DEL INFORME", dateLabel], ["PREPARADO POR", draft.author],
  ].map(([label, value]) => ({ label, value: singleLine(value) }));
  return {
    title: singleLine(draft.title),
    details,
    description: draft.description.trim(),
    penalties: (draft.penalties ?? []).map(({ code, description }) => ({ code, description })),
    photos: draft.photos.map(photo => ({
      uri: uriForPhoto(photo.file), title: singleLine(photo.title), description: photo.description.trim(),
    })),
  };
}
