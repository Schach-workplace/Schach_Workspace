# Implementation performance

Calendar now gives React Native a `SectionList` of individual task rows. The People list uses a `FlatList` with one scroll owner and keeps role-scoped filtering and navigation. Other large work, finance, report and conversation lists continue using their existing virtualized owners. [Calendar](../../mobile/src/DeadlineAgendaScreen.tsx) · [People](../../mobile/src/PeopleScreen.tsx)

On the Windows Node host the Calendar grouping benchmark used the old and new `groupAgenda` with identical all-day fixtures, alternating the implementations after warmup and taking medians over 20 samples. The same-day 50-task case measured 0.113 ms before and 0.100 ms after. The synthetic 5,000-task case measured 67.605 ms before and 6.370 ms after. Serialized grouping results were identical. This measures data processing and does not establish a native frame rate. [Grouping source](../../mobile/src/deadlineAgenda.ts)

The update adds no application runtime package or font download. Android Hermes bytecode grew from 5,851,546 to 5,901,160 bytes and iOS from 5,862,054 to 5,911,573 bytes. Each increased by less than 1%. The five new navigation bitmaps together are about 5 KB. Device runtime measurement remains pending for frame time, startup, memory and keyboard responsiveness. [Test report](TEST_REPORT.md)
