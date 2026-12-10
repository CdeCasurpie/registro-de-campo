import { File } from "expo-file-system";
import { ImageManipulator, SaveFormat } from "expo-image-manipulator";
import * as Picker from "expo-image-picker";
import { Draft, Photo, maxPhotos, newId } from "./model";
import { finishPicker, getPickerTarget, getReports, photoFile, recordError, setPickerTarget } from "./store";

export type PhotoSource = { uri: string; width: number; height: number };

export async function copyImage(asset: PhotoSource): Promise<Photo> {
  const context = ImageManipulator.manipulate(asset.uri);
  try {
    if (Math.max(asset.width, asset.height) > 1440) {
      context.resize(asset.width >= asset.height ? { width: 1440 } : { height: 1440 });
    }
    const image = await context.renderAsync();
    try {
      const data = await image.saveAsync({ format: SaveFormat.JPEG, compress: 0.78 });
      const id = newId();
      const file = `${id}.jpg`;
      const temp = new File(data.uri);
      try {
        await temp.copy(photoFile(file));
      } finally {
        try { if (temp.exists) temp.delete(); } catch { /* cache cleanup */ }
      }
      return { id, file, width: data.width, height: data.height, title: "", description: "" };
    } finally { image.release(); }
  } finally { context.release(); }
}

async function importImages(assets: PhotoSource[], remaining: number) {
  const photos: Photo[] = [];
  let failed = false;
  for (const asset of assets.slice(0, remaining)) {
    try { photos.push(await copyImage(asset)); }
    catch { failed = true; }
  }
  if (failed) await recordError("PHOTO_IMPORT_FAILED");
  return { photos, failed };
}

async function savePickedImages(draft: Draft, assets: PhotoSource[]) {
  const { photos, failed } = await importImages(assets, maxPhotos - draft.photos.length);
  const updated = photos.length ? { ...draft, photos: [...draft.photos, ...photos] } : draft;
  await finishPicker(photos.length ? updated : null);
  return { updated, photos, failed };
}

export async function selectGallery(draft: Draft) {
  await setPickerTarget(draft.id);
  try {
    const result = await Picker.launchImageLibraryAsync({
      mediaTypes: ["images"], exif: false, allowsMultipleSelection: true,
      selectionLimit: maxPhotos - draft.photos.length,
    });
    return await savePickedImages(draft, result.canceled ? [] : result.assets);
  } catch (error) {
    await finishPicker(null).catch(() => undefined);
    throw error;
  }
}

export async function recoverPhotos(): Promise<{ id: string; failed: boolean } | null> {
  const target = await getPickerTarget();
  if (!target) return null;
  try {
    const row = (await getReports()).find(report => report.draft.id === target);
    if (!row) {
      await finishPicker(null);
      return null;
    }
    // The Android result can reach Expo just after the new activity has initialized JS.
    let result = await Picker.getPendingResultAsync();
    for (let i = 0; result === null && i < 4; i++) {
      await new Promise(resolve => setTimeout(resolve, 200));
      result = await Picker.getPendingResultAsync();
    }
    if (!result || !("canceled" in result) || result.canceled) {
      const failed = Boolean(result && !("canceled" in result));
      if (failed) await recordError("PHOTO_IMPORT_FAILED");
      await finishPicker(null);
      return { id: target, failed };
    }
    const { failed } = await savePickedImages(row.draft, result.assets);
    return { id: target, failed };
  } catch {
    await recordError("PHOTO_IMPORT_FAILED");
    await finishPicker(null).catch(() => undefined);
    return { id: target, failed: true };
  }
}
