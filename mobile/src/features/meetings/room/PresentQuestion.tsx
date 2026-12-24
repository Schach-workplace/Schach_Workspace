// M9-T11.2 and .3: one question before my screen is shown without the sheet "Who presents?".
import { ConfirmSheet } from "../../../ui/ConfirmSheet";
import { icons } from "../../../ui/icons";
import { EVERYTHING_IS_SEEN } from "./WhoPresentsSheet";

export type PresentQuestionProps = {
  /** instead: another screen goes away. asked: a host asks me. */
  why: "instead" | "asked";
  /** Who presents now, "" for nobody. */
  presenter: string;
  onPresent: () => void;
  onClose: () => void;
};

export function PresentQuestion({ why, presenter, onPresent, onClose }: PresentQuestionProps) {
  const goesAway = presenter ? `The screen of ${presenter} goes away. ` : "";
  return (
    <ConfirmSheet
      open
      title={why === "asked" ? "The host asks you to present" : `Present instead of ${presenter}?`}
      detail={goesAway + EVERYTHING_IS_SEEN}
      detailIcon={icons.info}
      confirmLabel="Present"
      confirmIcon={icons.present}
      cancelLabel="Not now"
      onConfirm={onPresent}
      onClose={onClose}
    />
  );
}
