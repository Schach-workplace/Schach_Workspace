// M9-T04.2 and .3: share a guest link. Only the organizer and the host get here, and the server checks it again.
// The page mounts the sheet only while it is open, so the address goes away with it.
import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import type { GuestLink } from "../../../../shared/communication/meetingGuests";
import { Button } from "../../ui/Button";
import { ConfirmSheet } from "../../ui/ConfirmSheet";
import { copyText } from "../../ui/copyText";
import { Field, FieldFrame } from "../../ui/Field";
import { FilterChip } from "../../ui/FilterChip";
import { icons } from "../../ui/icons";
import { ListRow } from "../../ui/ListRow";
import { Loading } from "../../ui/Loading";
import { MenuRow } from "../../ui/MenuRow";
import { useMessage } from "../../ui/Message";
import { Notice } from "../../ui/Notice";
import { Sheet } from "../../ui/Sheet";
import { TextButton } from "../../ui/TextButton";
import { color, radius, size, space, stroke, text } from "../../ui/theme";
import { Tile } from "../../ui/Tile";
import { momentWords } from "../meetings/meetingTimes";
import { deviceTimeZone } from "../meetings/useMeetingCalendar";
import { GuestListSheet } from "./GuestListSheet";
import { linkStateWords, stopWords, usedWords } from "./guestWords";
import { GUEST_COUNTS, shareAddress, useGuestLinks, type LinkEnd, type ShareWay } from "./useGuestLinks";

export type HostLinkSheetProps = {
  company: string;
  meetingId: string;
  occurrenceId: string;
  title: string; // of the meeting
  endAt?: string; // the planned end: no choice may be longer than the meeting
  reconnecting?: boolean; // in a call that comes back
  /** People of the company. Only for the organizer. */
  onInvitePeople?: () => void;
  /** The page could not find out who may invite people. */
  onRetryPeople?: () => void;
  onClose: () => void;
};

const ENDS: readonly { end: LinkEnd; label: string }[] = [
  { end: null, label: "Until the meeting ends" },
  { end: 60, label: "1 hour" },
  { end: 1440, label: "1 day" },
];
const WAYS: readonly { way: ShareWay; label: string; icon: typeof icons.message }[] = [
  { way: "message", label: "Message", icon: icons.message },
  { way: "email", label: "Email", icon: icons.email },
  { way: "other", label: "Other apps", icon: icons.share },
];

export function HostLinkSheet(props: HostLinkSheetProps) {
  return <Links key={JSON.stringify([props.company, props.meetingId, props.occurrenceId])} {...props} />;
}

function Links({
  company,
  meetingId,
  occurrenceId,
  title,
  endAt,
  reconnecting = false,
  onInvitePeople,
  onRetryPeople,
  onClose,
}: HostLinkSheetProps) {
  const say = useMessage();
  const guest = useGuestLinks({ company, meetingId, occurrenceId, withLinks: true, reconnecting });
  const { issued, links, ready, busy } = guest;
  const [now] = useState(() => Date.now());
  const [more, setMore] = useState(false);
  const [showLinks, setShowLinks] = useState(false);
  const [showGuests, setShowGuests] = useState(false);
  const [stopping, setStopping] = useState("");
  const [leaving, setLeaving] = useState<"close" | "another" | null>(null);

  const zone = deviceTimeZone("UTC");
  const end = endAt ? Date.parse(endAt) : NaN;
  const ends = ENDS.filter((one) => one.end === null || Number.isNaN(end) || now + one.end * 60_000 < end);
  const others = links.filter((link) => link.id !== issued?.link.id);
  const toStop = links.find((link) => link.id === stopping) ?? (issued?.link.id === stopping ? issued.link : undefined);
  const untilWords = ({ expiresAt }: GuestLink) => {
    const at = Date.parse(expiresAt);
    const day = momentWords(at, zone, now);
    return at === end ? `Until the meeting ends: ${day}` : `Until ${day.replace(/^T(oday|omorrow)/, (word) => word.toLowerCase())}`;
  };
  const close = () => {
    guest.forgetIssued();
    onClose();
  };
  // Nobody can see the address again, so it never goes without a word
  const leave = (to: "close" | "another") => {
    if (issued && !issued.given) setLeaving(to);
    else if (to === "close") close();
    else guest.startAnother();
  };

  async function send(way: ShareWay, address: string) {
    try {
      if (await shareAddress(way, address, title)) guest.markGiven();
    } catch {
      say({ kind: "failed", title: "The link was not shared", detail: "Copy it, or try another app." });
    }
  }

  return (
    <Sheet
      open
      title="Share meeting link"
      busy={!!busy}
      error={guest.problem || undefined}
      onClose={() => leave("close")}
      actions={
        ready && !issued ? (
          <Button
            kind="primary"
            label="Make a link"
            icon={icons.guestLink}
            busy={busy === "issue"}
            busyLabel="Making the link…"
            testID="guest-link-make"
            onPress={() => {
              if (guest.labelProblem) setMore(true);
              else void guest.issue();
            }}
          />
        ) : undefined
      }
    >
      <View style={styles.body}>
        {guest.loading ? <Loading label="Loading the links" /> : null}
        {reconnecting ? <Notice text="Checking your access. One moment." /> : null}
        {guest.readProblem ? (
          <Notice kind="red" text={guest.readProblem} action={{ label: "Try again", onPress: guest.retry }} />
        ) : null}

        {ready && issued ? (
          <>
            <View style={styles.address}>
              <Text selectable testID="guest-link-address" style={styles.addressText}>
                {issued.url}
              </Text>
              <TextButton
                label="Copy"
                icon={icons.copy}
                testID="guest-link-copy"
                onPress={() =>
                  void copyText(issued.url, "Link", say).then((copied) => {
                    if (copied) guest.markGiven();
                  })
                }
              />
            </View>
            <Text style={styles.strong}>Copy it now, you cannot see it again.</Text>
            <View style={styles.tiles}>
              {WAYS.map(({ way, label, icon }) => (
                <Tile
                  key={way}
                  kind="action"
                  label={label}
                  icon={icon}
                  style={styles.tile}
                  testID={`guest-link-${way}`}
                  onPress={() => void send(way, issued.url)}
                />
              ))}
            </View>
          </>
        ) : null}

        {ready ? (
          <View style={styles.line}>
            <icons.security size={size.icon} color={color.ink} strokeWidth={stroke.icon} />
            <Text style={styles.note}>
              Guests open the link in a browser and enter their name. They can join after a host admits them.
            </Text>
          </View>
        ) : null}

        {ready && issued ? (
          <View>
            <Text style={styles.strong}>{untilWords(issued.link)}</Text>
            <Text style={styles.quiet}>{usedWords(issued.link)}</Text>
          </View>
        ) : null}

        {ready && !issued ? (
          <>
            <FieldFrame label="How many people can use it" loose>
              <View accessibilityRole="radiogroup" accessibilityLabel="How many people can use it" style={styles.chips}>
                {GUEST_COUNTS.map((count) => (
                  <FilterChip
                    key={count}
                    choice="one"
                    label={String(count)}
                    spokenLabel={count === 1 ? "1 person" : `${count} people`}
                    on={guest.uses === count}
                    onPress={() => guest.setUses(count)}
                  />
                ))}
              </View>
            </FieldFrame>
            <FieldFrame label="Link works for" loose>
              <View accessibilityRole="radiogroup" accessibilityLabel="Link works for" style={styles.chips}>
                {ends.map((one) => (
                  <FilterChip
                    key={String(one.end)}
                    choice="one"
                    label={one.label}
                    on={guest.end === one.end}
                    onPress={() => guest.setEnd(one.end)}
                  />
                ))}
              </View>
            </FieldFrame>
            {more || guest.label ? (
              <Field
                label="For whom? (optional)"
                value={guest.label}
                error={guest.labelProblem || undefined}
                help="Only you and the other hosts see this."
                onChangeText={guest.setLabel}
              />
            ) : (
              <TextButton label="More" spokenLabel="More, write for whom the link is" onPress={() => setMore(true)} />
            )}
          </>
        ) : null}
      </View>

      {ready && issued ? (
        <>
          <MenuRow
            icon={icons.linkStopped}
            label="Stop this link"
            detail="Nobody new can use it"
            danger
            testID="guest-link-stop"
            onPress={() => setStopping(issued.link.id)}
          />
          <MenuRow icon={icons.add} label="Make another link" onPress={() => leave("another")} />
        </>
      ) : null}
      {ready && others.length ? (
        <MenuRow
          icon={icons.guestLink}
          label={`${issued ? "Other links" : "Links"} (${others.length})`}
          detail={showLinks ? "Hide them" : "See who can use them, or stop one"}
          testID="guest-link-others"
          onPress={() => setShowLinks(!showLinks)}
        />
      ) : null}
      {ready && showLinks
        ? others.map((link, at) => {
            const name = link.label || "Guest link";
            const facts = [linkStateWords[link.state], usedWords(link)];
            if (link.state === "active") facts.push(untilWords(link));
            return (
              <ListRow
                key={link.id}
                first={!at}
                title={name}
                second={facts.join(", ")}
                spokenLabel={[name, ...facts].join(", ")}
                end={
                  link.state === "revoked" ? undefined : (
                    <TextButton label="Stop" spokenLabel={`Stop this link: ${name}`} onPress={() => setStopping(link.id)} />
                  )
                }
              />
            );
          })
        : null}
      {ready && showLinks && guest.hasEarlierLinks ? (
        <View style={styles.body}>
          <TextButton label={guest.busy === "link-history" ? "Loading links…" : "Load earlier links"} onPress={() => void guest.loadEarlierLinks()} />
        </View>
      ) : null}
      {ready ? (
        <MenuRow
          icon={icons.people}
          label={guest.guests.length ? `Guests (${guest.guests.length})` : "Guests"}
          detail="Who waits and who is in the meeting"
          testID="guest-link-guests"
          onPress={() => setShowGuests(true)}
        />
      ) : null}
      {onInvitePeople && !reconnecting && !guest.denied ? (
        <MenuRow icon={icons.invite} label="Invite people" detail="People of this chat" onPress={onInvitePeople} />
      ) : null}
      {onRetryPeople && !reconnecting && !guest.denied ? (
        <View style={styles.body}>
          <Notice
            kind="red"
            text="We could not check who can invite people."
            action={{ label: "Try again", spokenLabel: "Try again to check who can invite people", onPress: onRetryPeople }}
          />
        </View>
      ) : null}

      <ConfirmSheet
        open={!!toStop}
        title="Stop this link?"
        detail={toStop ? stopWords(toStop, links, guest.guests) : undefined}
        confirmLabel="Stop this link"
        confirmIcon={icons.linkStopped}
        danger
        busy={busy.startsWith("stop")}
        busyLabel="Stopping…"
        error={guest.problem || undefined}
        onClose={() => setStopping("")}
        onConfirm={() => {
          void guest.stop(stopping).then((stopped) => {
            if (!stopped) return;
            setStopping("");
            say({ kind: "done", title: "Link stopped", detail: "Nobody can use it any more." });
          });
        }}
      />
      <ConfirmSheet
        open={!!leaving && !!issued}
        title={leaving === "another" ? "Make another link?" : "Close without the link?"}
        detail="You did not copy or share the link. You cannot see it again. It still works until you stop it."
        confirmLabel={leaving === "another" ? "Make another link" : "Close"}
        onClose={() => setLeaving(null)}
        onConfirm={() => {
          setLeaving(null);
          if (leaving === "close") close();
          else guest.startAnother();
        }}
      />
      {showGuests ? (
        <GuestListSheet
          company={company}
          meetingId={meetingId}
          occurrenceId={occurrenceId}
          reconnecting={reconnecting}
          onClose={() => setShowGuests(false)}
        />
      ) : null}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  body: { paddingTop: space.xs, paddingHorizontal: space.lg, paddingBottom: space.lg, gap: space.lg },
  address: {
    minHeight: size.field + space.xxs, // 56 in the design
    paddingLeft: space.wide,
    paddingRight: space.sm,
    paddingVertical: space.xs,
    borderRadius: radius.field,
    backgroundColor: color.soft,
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    gap: space.near,
  },
  addressText: { ...text.label, color: color.ink, flexGrow: 1, flexShrink: 1, flexBasis: 160, minWidth: 0 },
  tiles: { flexDirection: "row", flexWrap: "wrap", gap: space.near },
  tile: { flexGrow: 1, flexBasis: 90 }, // three in a line; with large text the last one goes under
  line: { flexDirection: "row", gap: space.md },
  note: { ...text.note, color: color.ink, flex: 1 },
  strong: { ...text.label, color: color.ink },
  quiet: { ...text.meta, color: color.sub },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
});
