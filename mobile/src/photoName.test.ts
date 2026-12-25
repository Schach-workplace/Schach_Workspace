import { expect, it } from "vitest";
import { photoName } from "./photoName";

const NUMBER = "f3be2299-63f7-4bb8-a770-1e0451ba2383";
it.each([
  [{ fileName: `${NUMBER}.jpeg`, uri: "file:///a" }, "Photo.jpeg"],
  [{ fileName: `${NUMBER.toUpperCase()}.JPG`, uri: "file:///a" }, "Photo.jpg"],
  [{ fileName: `${NUMBER}.mp4`, uri: "file:///a", type: "video" }, "Video.mp4"],
  [{ fileName: "Slab 3 north.jpg", uri: "file:///a" }, "Slab 3 north.jpg"],
  [{ fileName: `Slab ${NUMBER}.jpg`, uri: "file:///a" }, `Slab ${NUMBER}.jpg`],
  [{ fileName: null, uri: "file:///a.PNG" }, "Photo.png"],
  [{ uri: "file:///a.jpg" }, "Photo.jpg"],
  [{ uri: "file:///a", type: "video" }, "Video.mp4"],
])("gives %o a name for people", (asset, name) => {
  expect(photoName(asset)).toBe(name);
});
