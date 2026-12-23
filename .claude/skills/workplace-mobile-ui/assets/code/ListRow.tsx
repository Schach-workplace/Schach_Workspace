import { ChevronRight, Circle, CircleCheck, CircleX, ClockAlert, Contrast, Eye, Hourglass, OctagonX, type LucideIcon } from 'lucide-react-native';
import type { ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { color, size, status, text, tone } from './theme';

export type StatusName = keyof typeof status;
const SHAPE: Record<StatusName, LucideIcon> = {
  todo: Circle, inProgress: Contrast, review: Eye, approval: Hourglass, done: CircleCheck, approved: CircleCheck, refused: CircleX, blocked: OctagonX, late: ClockAlert,
};

// The coloured square with an icon at the start of a row.
export function IconBox({ icon: Icon, of = 'grey', box = 44 }: { icon: LucideIcon; of?: keyof typeof tone; box?: number }) {
  return (
    <View style={{ width: box, height: box, borderRadius: box / 4, backgroundColor: tone[of][1], alignItems: 'center', justifyContent: 'center' }}>
      <Icon size={Math.round(box * 0.56)} color={tone[of][0]} strokeWidth={2} />
    </View>
  );
}
export const StatusBox = ({ of }: { of: StatusName }) => <IconBox icon={SHAPE[of]} of={status[of].tone} />;

// The word beside the shape. Use both together.
export const StatusWord = ({ of }: { of: StatusName }) => (
  <Text style={[text.meta, { fontFamily: text.label.fontFamily, color: tone[status[of].tone][0] }]}>{status[of].label}</Text>
);

// A small icon with a word on the second line: due date, owner, amount.
export function Meta({ icon: Icon, children, late }: { icon: LucideIcon; children: string; late?: boolean }) {
  const c = late ? tone.red[0] : color.sub;
  return (
    <View style={styles.meta}>
      <Icon size={17} color={c} />
      <Text style={[text.meta, { color: c, flexShrink: 1 }]}>{children}</Text>
    </View>
  );
}

type Props = { lead: ReactNode; title: string; second?: ReactNode; end?: ReactNode; onPress: () => void; spokenLabel?: string };

// The whole row is one big button that opens the thing. A small <Button> may sit in `end` (Join, Ask).
export function ListRow({ lead, title, second, end, onPress, spokenLabel }: Props) {
  return (
    <View style={styles.row}>
      <Pressable
        onPress={onPress}
        accessibilityRole="button"
        accessibilityLabel={spokenLabel}
        style={({ pressed }) => [styles.press, pressed && { backgroundColor: color.soft }]}
      >
        {lead}
        <View style={styles.words}>
          <Text style={[text.rowTitle, { color: color.ink }]}>{title}</Text>
          {second ? <View style={styles.second}>{second}</View> : null}
        </View>
        {end === undefined && <ChevronRight size={22} color={color.sub} />}
      </Pressable>
      {end ? <View style={styles.end}>{end}</View> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { backgroundColor: color.card, borderBottomWidth: 1, borderBottomColor: color.line, flexDirection: 'row', alignItems: 'center', paddingRight: 14 },
  press: { flex: 1, minHeight: size.row, paddingLeft: 16, paddingVertical: 12, flexDirection: 'row', alignItems: 'center', gap: 12 },
  end: { alignSelf: 'center' },
  words: { flex: 1, minWidth: 0, gap: 4 },
  second: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 14, rowGap: 3 },
  meta: { flexDirection: 'row', alignItems: 'center', gap: 5 },
});
