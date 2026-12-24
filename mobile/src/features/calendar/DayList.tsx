// M9-T08.3: the rows of one day: first the meetings, then the task deadlines.
import { router } from "expo-router";
import { View } from "react-native";
import { IconBox } from "../../ui/IconBox";
import { icons } from "../../ui/icons";
import { ListRow } from "../../ui/ListRow";
import { SectionTitle } from "../../ui/SectionTitle";
import { shiftDate } from "../../workDates";
import { meetingFacts, shortDay, weekdayAndNumber, type MeetingContext } from "../meetings/list/groupMeetings";
import { useWorkspace } from "../shell/WorkspaceProvider";
import { DeadlineRow } from "../tasks/DeadlineRow";
import type { CalendarDay } from "./useCalendarDays";

/** "Today, Wednesday 23", "Tomorrow, Thursday 24", "Friday 25", and in another month "Fri 1 Jan 2027". */
export function dayTitle(date: string, today: string): string {
  if (date === today) return `Today, ${weekdayAndNumber(date)}`;
  if (date === shiftDate(today, 1)) return `Tomorrow, ${weekdayAndNumber(date)}`;
  return date.slice(0, 7) === today.slice(0, 7) ? weekdayAndNumber(date) : shortDay(date, today);
}

export type DayListProps = { day: CalendarDay; today: string; context: MeetingContext };

export function DayList({ day, today, context }: DayListProps) {
  const { company, work } = useWorkspace();
  const nameOf = (id: string) => work?.people.find((person) => person.id === id)?.name ?? "Nobody";
  return (
    <View testID={`calendar-day-${day.date}`}>
      <SectionTitle title={dayTitle(day.date, today)} />
      {day.meetings.map((meeting, i) => {
        const { title, second, oneToOne } = meetingFacts(meeting, true, context);
        return (
          <ListRow
            key={meeting.id}
            testID="calendar-meeting"
            first={i === 0}
            lead={<IconBox icon={oneToOne ? icons.oneToOne : icons.meetings} />}
            title={title}
            second={second}
            spokenLabel={`Meeting, ${title}, ${second}`}
            onPress={() =>
              router.push({
                pathname: "/meeting/[id]",
                params: { company, id: meeting.meetingId, occurrence: meeting.id },
              })
            }
          />
        );
      })}
      {day.deadlines.map(({ task, time }, i) => (
        <DeadlineRow
          key={task.id}
          task={task}
          time={time}
          owner={nameOf(task.ownerId)}
          first={i === 0 && !day.meetings.length}
          onPress={() => router.push({ pathname: "/task/[id]", params: { id: task.id, company } })}
        />
      ))}
    </View>
  );
}
