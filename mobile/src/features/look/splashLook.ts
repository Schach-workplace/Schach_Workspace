// The first picture that the phone itself shows. Android 12 and newer keeps one for the app until it is changed;
// an iPhone and an older Android always show the one of the app: both marks.
import { requireOptionalNativeModule } from "expo";
import { Platform } from "react-native";
import type { CompanyLook } from "./companyLook";

type SplashLookModule = { setLook(look: CompanyLook | null): Promise<boolean> };
const native = () =>
  Platform.OS === "android" ? requireOptionalNativeModule<SplashLookModule>("SchachSplashLook") : null;

/** The phone showed the mark of the company already, so nothing has to change over. */
export const keepsSplashLook = () => Platform.OS === "android" && Number(Platform.Version) >= 31 && !!native();

/** For the next start. It is only decoration: when it fails, the picture with both marks stays. */
export async function setSplashLook(look: CompanyLook | null): Promise<void> {
  try {
    await native()?.setLook(look);
  } catch {
    // The next start tries again
  }
}
