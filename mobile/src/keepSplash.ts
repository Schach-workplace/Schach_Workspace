// The first line of the app: keep the start picture. The phone carries this out a moment later. Asked while the pages
// load, it came after the first empty page, and the phone showed that page in grey until the opening was there.
import * as SplashScreen from "expo-splash-screen";

void SplashScreen.preventAutoHideAsync().catch(() => {});
