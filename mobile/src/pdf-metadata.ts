import { PDFDocument } from "pdf-lib";

const creator = "AutoInspect · CdeCasurpie · https://github.com/CdeCasurpie";

export async function addReportMetadata(bytes: Uint8Array, title: string, author: string) {
  const document = await PDFDocument.load(bytes, { updateMetadata: false });
  document.setCreator(creator);
  document.setTitle(title);
  document.setAuthor(author);
  return document.save({ useObjectStreams: false });
}
