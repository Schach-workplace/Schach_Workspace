import { Redirect, useLocalSearchParams, useRouter } from "expo-router";

// The page with all shared parts, only for us. In a release __DEV__ is false: Metro removes the require,
// so the gallery and its example names are not in the bundle, and the address goes to Home.
const Gallery = __DEV__
  ? // eslint-disable-next-line @typescript-eslint/no-require-imports -- an import would stay in the release
    (require("../features/gallery/GalleryScreen") as typeof import("../features/gallery/GalleryScreen")).GalleryScreen
  : null;

// workspace://ui-gallery, or workspace://ui-gallery?group=rows
export default function UiGalleryRoute() {
  const router = useRouter();
  const { group } = useLocalSearchParams<{ group?: string }>();
  if (!Gallery) return <Redirect href="/(tabs)/home" />;
  return (
    <Gallery
      key={group}
      first={group}
      onBack={() => {
        if (router.canGoBack()) router.back();
        else router.replace("/(tabs)/home");
      }}
    />
  );
}
