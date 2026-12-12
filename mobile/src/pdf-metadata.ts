import { PDFDocument, ParseSpeeds } from "pdf-lib";

const creator = "Generador de Informes · CdeCasurpie · https://github.com/CdeCasurpie";

export async function addReportMetadata(base64: string, title: string, author: string) {
  const document = await PDFDocument.load(base64, { updateMetadata: false, parseSpeed: ParseSpeeds.Fastest });
  document.setCreator(creator);
  document.setTitle(title);
  document.setAuthor(author);
  return document.saveAsBase64({ useObjectStreams: false, objectsPerTick: Infinity });
}
