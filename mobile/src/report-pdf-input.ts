import type { Draft } from "./model";

export function reportPdfInput(draft: Draft, dateLabel: string, uriForPhoto: (file: string) => string) {
  const singleLine = (text: string) => text.trim().replace(/\s+/g, " ");
  const generalObservations = draft.generalObservations?.trim();
  const details = [
    ["TÍTULO", draft.title], ["FECHA", dateLabel], ["NOMBRE CONTRATA", draft.contractor.name],
    ["PREPARADO POR", draft.author], ["DEPARTAMENTO", draft.department.name],
  ].map(([label, value]) => ({ label, value: singleLine(value) }));
  return {
    details,
    description: draft.description.trim(),
    ...(generalObservations ? { generalObservations } : {}),
    penalties: (draft.penalties ?? []).map(({ code, description }) => ({ code, description })),
    photos: draft.photos.map(photo => ({
      uri: uriForPhoto(photo.file), title: singleLine(photo.title), description: photo.description.trim(),
    })),
  };
}
