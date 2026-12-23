import type { ImageSourcePropType } from "react-native";
import type { Person } from "../../ui/Avatar";
import type { PickPerson } from "../../ui/PersonPicker";

// Example names, amounts and dates of the design. They live only in this folder, never in the app itself.
export const nothing = () => undefined;

export const TIME_ZONE = "Asia/Kolkata";
export const SAVED_AT = new Date(2026, 11, 24, 16, 5).getTime(); // 4:05 pm on the phone
export const LONG_NAME = "Venkatanarasimharajuvaripeta Subramaniam Krishnamoorthy";
export const LONG_TITLE =
  "Check the Mivan formwork, the scaffolding and the safety screens on floors 14 to 18 before the pour";

export const aditi: Person = { id: "aditi", name: "Aditi Rao" };
export const ananya: Person = { id: "ananya", name: "Ananya Nair" };
export const dev: Person = { id: "dev", name: "Dev Kulkarni" };
export const kiran: Person = { id: "kiran", name: "Kiran Shetty" };
export const longPerson: Person = { id: "long", name: LONG_NAME };

// Any picture of the app does: the gallery shows the frame around it
export const picture = require("../../../assets/icon.png") as ImageSourcePropType;
export const withPhoto: Person = { id: "photo", name: "Neha Kapoor", photo: picture };
export const missingPicture: ImageSourcePropType = { uri: "file:///not-there.jpg" };

// Seven or more, so that the list has its search. Two people have the same name
export const people: readonly PickPerson[] = [
  { id: "rohan", name: "Rohan Mehta (you)", detail: "Founder" },
  { id: "aditi", name: "Aditi Rao", detail: "Projects" },
  { id: "ananya", name: "Ananya Nair", detail: "Finance" },
  { id: "dev", name: "Dev Kulkarni", detail: "Manufacturing" },
  { id: "kiran", name: "Kiran Shetty", detail: "Site work" },
  { id: "neha", name: "Neha Kapoor", detail: "People" },
  { id: "vikram-1", name: "Vikram Desai", detail: "Design" },
  { id: "vikram-2", name: "Vikram Desai", detail: "Site work" },
  { id: "long", name: LONG_NAME, detail: "Safety" },
];
