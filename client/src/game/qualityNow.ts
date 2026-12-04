import { isTouchDevice } from "../device";
import { useSettingsStore } from "../stores/settingsStore";
import { softwareGl } from "./gpuProbe";
import { resolveQuality, type GraphicsSetting, type QualityTier } from "./quality";

/** The tier a graphics setting gives on this device ("auto": light on a touch device or where WebGL is drawn in software). */
export function qualityFor(graphics: GraphicsSetting): QualityTier {
  return resolveQuality(graphics, isTouchDevice, graphics === "auto" && softwareGl());
}

/** The tier in force right now, outside React: the one `useQualityTier` gives the scenes (the village, 케이슨랜드). */
export function qualityNow(): QualityTier {
  return qualityFor(useSettingsStore.getState().settings.graphics);
}
