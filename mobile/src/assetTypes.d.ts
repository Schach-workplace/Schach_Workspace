declare module "*.png" {
  const image: import("react-native").ImageSourcePropType;
  export default image;
}

declare module "*.svg" {
  const asset: number;
  export default asset;
}

declare module "*.webp" {
  const asset: number;
  export default asset;
}
declare module "*.css";
