import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { Avatar } from "../../ui/Avatar";
import { BarRow } from "../../ui/BarRow";
import { Button } from "../../ui/Button";
import { Card } from "../../ui/Card";
import { CountBadge } from "../../ui/CountBadge";
import { FactGrid } from "../../ui/FactGrid";
import { FactRow } from "../../ui/FactRow";
import { FileRow, type FileRowState } from "../../ui/FileRow";
import { FoldCard } from "../../ui/FoldCard";
import { IconBox } from "../../ui/IconBox";
import { ListRow } from "../../ui/ListRow";
import { MenuRow } from "../../ui/MenuRow";
import { Meta } from "../../ui/Meta";
import { PhotoTile } from "../../ui/PhotoTile";
import { ProgressBar } from "../../ui/ProgressBar";
import { SectionTitle } from "../../ui/SectionTitle";
import { StatusBox, statusLook, type StatusName } from "../../ui/StatusBox";
import { StatusWord } from "../../ui/StatusWord";
import { TextButton } from "../../ui/TextButton";
import { Tile } from "../../ui/Tile";
import { Timeline } from "../../ui/Timeline";
import { UploadProgress } from "../../ui/UploadProgress";
import { icons } from "../../ui/icons";
import { avatar, color, size, space, text } from "../../ui/theme";
import { Part, State } from "./Show";
import {
  LONG_NAME,
  LONG_TITLE,
  aditi,
  ananya,
  dev,
  longPerson,
  missingPicture,
  nothing,
  picture,
  withPhoto,
} from "./examples";

export function RowsGroup() {
  return (
    <>
      <Lists />
      <Statuses />
      <Faces />
      <Facts />
      <Cards />
      <Numbers />
      <Steps />
      <Files />
    </>
  );
}

function Lists() {
  return (
    <>
      <Part name="SectionTitle">
        <State id="section-title" label="Alone, with a button" wide>
          <SectionTitle title="Next 7 days" />
          <SectionTitle title="Late" tight end={<TextButton label="See all" onPress={nothing} />} />
        </State>
      </Part>
      <Part name="ListRow">
        <State id="list-row" label="Status, person, word, button, long title, only to read" wide>
          <View>
            <ListRow
              first
              lead={<StatusBox of="late" />}
              title="Reconcile October receivables"
              second={
                <>
                  <StatusWord of="late" />
                  <Meta icon={icons.date} late>
                    3 days late
                  </Meta>
                  <Meta icon={icons.person}>Dev Kulkarni</Meta>
                </>
              }
              spokenLabel="Reconcile October receivables, late, 3 days late, Dev Kulkarni"
              onPress={nothing}
            />
            <ListRow
              lead={<Avatar person={aditi} size={avatar.list} presence="online" decorative />}
              title="Aditi Rao"
              second="The drawings are ready"
              trail={<CountBadge count={3} spokenLabel="3 unread messages" />}
              onPress={nothing}
            />
            <ListRow lead={<StatusBox of="approval" />} title="EXP-0007" second="₹12,500.00" trail="Decide" onPress={nothing} />
            <ListRow
              lead={<IconBox icon={icons.meetings} />}
              title="Podium drawings review"
              second="Now, 4 people"
              end={<Button kind="dark" label="Join" spokenLabel="Join Podium drawings review" onPress={nothing} />}
            />
            <ListRow lead={<StatusBox of="todo" />} title={LONG_TITLE} second={LONG_NAME} onPress={nothing} />
            <ListRow title="Only to read" second="No arrow" />
          </View>
        </State>
      </Part>
      <Part name="MenuRow">
        <State id="menu-row" label="Normal, with detail, cannot be undone" wide>
          <View>
            <MenuRow icon={icons.edit} label="Edit task" onPress={nothing} />
            <MenuRow icon={icons.linkStopped} label="Stop the guest link" detail="Nobody new can use it" onPress={nothing} />
            <MenuRow icon={icons.remove} label="Delete task" danger onPress={nothing} />
          </View>
        </State>
      </Part>
    </>
  );
}

function Statuses() {
  return (
    <Part name="StatusBox and StatusWord">
      <State id="status" label="Every status: shape, colour and word">
        {(Object.keys(statusLook) as StatusName[]).map((name) => (
          <View key={name} style={styles.status}>
            <StatusBox of={name} />
            <StatusWord of={name} />
          </View>
        ))}
      </State>
      <State id="status-icon" label="With its icon, and large" row>
        <StatusWord of="approval" withIcon />
        <StatusWord of="approvedUnpaid" withIcon large />
      </State>
      <State id="meta" label="Meta: normal, late" row>
        <Meta icon={icons.date}>Sun 27 Dec</Meta>
        <Meta icon={icons.late} late>
          3 days late
        </Meta>
        <Meta icon={icons.place}>{LONG_NAME}</Meta>
      </State>
      <State id="icon-box" label="IconBox: four colours, four sizes" row>
        <IconBox icon={icons.expense} />
        <IconBox icon={icons.review} of="blue" box={avatar.row} />
        <IconBox icon={icons.done} of="green" box={size.fileBox} />
        <IconBox icon={icons.blocked} of="red" box={size.receiptBox} />
      </State>
      <State id="count-badge" label="CountBadge: 1, 12, very large" row>
        <CountBadge count={1} />
        <CountBadge count={12} />
        <CountBadge count={1234} />
      </State>
    </Part>
  );
}

function Faces() {
  return (
    <Part name="Avatar">
      <State id="avatar" label="Letters, photo, online, long name" row>
        <Avatar person={aditi} size={avatar.row} />
        <Avatar person={withPhoto} size={avatar.people} />
        <Avatar person={dev} size={avatar.list} presence="online" />
        <Avatar person={longPerson} size={avatar.detail} />
        <Avatar person={{ ...ananya, photo: missingPicture }} size={avatar.list} />
      </State>
      <State id="avatar-dark" label="In the top bar and in a call" on="bar" row>
        <Avatar person={aditi} size={avatar.bar} on="bar" presence="online" />
        <Avatar person={ananya} size={avatar.callTile} on="call" />
      </State>
    </Part>
  );
}

function Facts() {
  return (
    <>
      <Part name="FactRow">
        <State id="fact-row" label="To read, to change, long value" wide>
          <View>
            <FactRow icon={icons.vendor} label="Vendor" value="Sample Safety Academy" />
            <FactRow icon={icons.priority} label="Priority" value="High" action="Change" onPress={nothing} />
            <FactRow icon={icons.person} label="Owner" value={LONG_NAME} action="Change" onPress={nothing} />
          </View>
        </State>
      </Part>
      <Part name="FactGrid">
        <State id="fact-grid" label="Two columns, one with large text">
          <FactGrid
            facts={[
              { icon: icons.date, label: "Due 20 Dec", value: "3 days late", late: true },
              { icon: icons.person, label: "Owner", value: "Dev Kulkarni" },
              { icon: icons.reviewer, label: "Reviewer", value: LONG_NAME },
            ]}
          />
        </State>
      </Part>
    </>
  );
}

function Cards() {
  const [open, setOpen] = useState(true);
  const [closed, setClosed] = useState(false);
  return (
    <>
      <Part name="Card">
        <State id="card" label="Normal, strong, rows from edge to edge" on="page">
          <Card>
            <Text style={styles.words}>Podium drawings review</Text>
          </Card>
          <Card strong>
            <Text style={styles.words}>Something to decide</Text>
          </Card>
          <Card flush>
            <MenuRow icon={icons.history} label="History" onPress={nothing} />
          </Card>
        </State>
      </Part>
      <Part name="FoldCard">
        <State id="fold-card" label="Open, closed" on="page">
          <FoldCard title="More details" summary="1 of 14 filled" open={open} onToggle={() => setOpen(!open)}>
            <Text style={styles.words}>Project, department, tags and links</Text>
          </FoldCard>
          <FoldCard title={LONG_TITLE} summary="Nothing filled" open={closed} onToggle={() => setClosed(!closed)}>
            <Text style={styles.words}>Now it is open</Text>
          </FoldCard>
        </State>
      </Part>
    </>
  );
}

function Numbers() {
  return (
    <>
      <Part name="Tile">
        <State id="tile-number" label="Numbers, also very large" on="page">
          <View style={styles.pair}>
            <Tile label="Late tasks" value={4} detail="In 6 active projects" icon={icons.late} of="red" onPress={nothing} style={styles.half} />
            <Tile label="Done this week" value={0} icon={icons.done} of="green" style={styles.half} />
          </View>
          <Tile label="Waiting for payment" value="₹98,76,54,321.00" detail="1,234 expenses" icon={icons.finance} onPress={nothing} />
        </State>
        <State id="tile-page" label="A page, an action" on="page">
          <View style={styles.pair}>
            <Tile label="Reports" icon={icons.reports} onPress={nothing} style={styles.half} />
            <Tile kind="action" label="Take a photo" icon={icons.photo} onPress={nothing} style={styles.half} />
          </View>
        </State>
      </Part>
      <Part name="BarRow">
        <State id="bar-row" label="Full, part, empty, too much" wide>
          <View>
            <BarRow label="Projects" value={18} max={18} icon={icons.projects} onPress={nothing} />
            <BarRow label={LONG_NAME} value={46} max={60} valueText="46 h" tone="blue" />
            <BarRow label="Design" value={0} max={18} tone="green" />
            <BarRow label="Site work" value={72} max={40} valueText="72 h" tone="red" icon={icons.failed} />
          </View>
        </State>
      </Part>
      <Part name="ProgressBar">
        <State id="progress" label="0, 45 and 100 percent, thick">
          <ProgressBar value={0} max={100} spokenLabel="Phoenix Tower" />
          <ProgressBar value={45} max={100} spokenLabel="Phoenix Tower" of="blue" />
          <ProgressBar value={100} max={100} spokenLabel="Phoenix Tower" of="green" />
          <ProgressBar value={2} max={4} spokenLabel="Phoenix Tower" valueText="2 of 4 steps" thick />
        </State>
      </Part>
    </>
  );
}

function Steps() {
  return (
    <Part name="Timeline">
      <State id="timeline" label="Steps with a person, a reason and a long name">
        <Timeline
          items={[
            { id: "sent", title: "Expense sent", person: "Ananya Nair", time: "Mon 21 Dec, 10:12 am", icon: icons.send },
            {
              id: "back",
              title: "Expense rejected",
              person: LONG_NAME,
              time: "Tue 22 Dec, 9:30 am",
              detail: "The photo of the receipt cannot be read.",
              icon: icons.refused,
              of: "red",
            },
            {
              id: "done",
              title: "Expense approved",
              person: "Rohan Mehta",
              time: "Tue 22 Dec, 4:05 pm",
              icon: icons.done,
              of: "green",
              onPress: nothing,
            },
          ]}
        />
      </State>
    </Part>
  );
}

const FILE_STATES: readonly FileRowState[] = ["ready", "waiting", "uploading", "checking", "failed", "unavailable"];

function Files() {
  return (
    <>
      <Part name="FileRow">
        <State id="file-row" label="Every state, long name" wide>
          <View>
            {FILE_STATES.map((state) => (
              <FileRow
                key={state}
                name={state === "ready" ? "podium-drawings-floor-14-to-18-final-version-approved.pdf" : "receipt.jpg"}
                type={state === "ready" ? "application/pdf" : "image/jpeg"}
                size={4_404_019}
                state={state}
                onPress={nothing}
                onRemove={nothing}
              />
            ))}
          </View>
        </State>
      </Part>
      <Part name="PhotoTile">
        <State id="photo-tile" label="To open, to remove, chosen, not chosen, broken" row>
          <PhotoTile source={picture} spokenLabel="Receipt, photo 1" onPress={nothing} box={size.answer} />
          <PhotoTile source={picture} spokenLabel="Receipt, photo 2" onPress={nothing} onRemove={nothing} box={size.answer} />
          <PhotoTile source={picture} spokenLabel="Photo 3" onPress={nothing} chosen={2} box={size.answer} />
          <PhotoTile source={picture} spokenLabel="Photo 4" onPress={nothing} chosen={0} box={size.answer} />
          <PhotoTile source={missingPicture} spokenLabel="Photo 5" box={size.answer} />
        </State>
      </Part>
      <Part name="UploadProgress">
        <State id="upload" label="Every state">
          <UploadProgress name="receipt.jpg" state="preparing" onCancel={nothing} />
          <UploadProgress name="receipt.jpg" state="uploading" progress={0.45} onCancel={nothing} />
          <UploadProgress name="receipt.jpg" state="waiting" progress={0.45} onCancel={nothing} />
          <UploadProgress name="receipt.jpg" state="checking" />
          <UploadProgress name="receipt.jpg" state="clean" />
          <UploadProgress
            name="podium-drawings-floor-14-to-18-final-version-approved.pdf"
            state="failed"
            error="The file did not upload. Check your connection, then try again."
            onRetry={nothing}
            onCancel={nothing}
          />
          <UploadProgress name="receipt.jpg" state="cancelled" onRetry={nothing} onCancel={nothing} />
        </State>
      </Part>
    </>
  );
}

const styles = StyleSheet.create({
  status: { flexDirection: "row", alignItems: "center", gap: space.wide },
  words: { ...text.body, color: color.ink },
  pair: { flexDirection: "row", gap: space.md },
  half: { flex: 1 },
});
