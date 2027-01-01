// The orange mark of assets/brand/mark.svg. The opening moves it into the top bar of Home, so both draw the
// same shape. Silent: the place that shows it says the name.
import Svg, { Path } from "react-native-svg";
import { color } from "../../ui/theme";

const BOX = [293, 435] as const;
const SHAPE =
  "M3 187V150Q3 135 15 130C18 85 40 45 75 28L102 93L92 18C110 8 130 5 146 5C165 5 185 9 202 18L191 92L220 28C252 45 272 85 276 130Q290 135 290 150V187H238L232 194H62L55 187zM8 210H285C285 240 280 270 270 297L235 288L243 250H47L49 262L262 321C240 365 195 405 145 432C95 405 50 365 25 319L82 337L145 386L200 343L20 294C11 268 8 240 8 210z";

export function BrandMark({ height }: { height: number }) {
  return (
    <Svg width={(height * BOX[0]) / BOX[1]} height={height} viewBox={`0 0 ${BOX.join(" ")}`}>
      <Path d={SHAPE} fill={color.orange} />
    </Svg>
  );
}

/** For a drawing that holds the whole logo. */
BrandMark.shape = SHAPE;
