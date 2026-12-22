import { useReducer, type ReactNode } from "react";
import { ScrollView } from "react-native";
import { Box, Pressable, Text } from "../../GluestackUI";
import {
  galleryColumns,
  initialStageView,
  pageLabel,
  stageViewReducer,
  type StagePerson,
} from "../../../../shared/communication/callLayout";
import { degradedLabel, qualityIndicator } from "../../../../shared/communication/callVideo";
import { NativeStageVideo, NativeTileCaption } from "../stage/NativeStageTile";
import { useNativeStage, type NativeStageState } from "../stage/useNativeStage";
import { mediaColors, metrics, space } from "../../mobileTheme";

/**
 * What a meeting adds to the stage (T041 seam for host controls, hands and
 * chat), as on the web. `person.identity` is the provider identity the server
 * lists in T039's ModerationParticipant.identities. Chat and people are
 * sheets on phones: open them from `toolbar`.
 */
export interface NativeStageSlots {
  /** Under a person's name, e.g. a role or a raised hand. */
  tileBadge?: (person: StagePerson) => ReactNode;
  /** Before a tile's pin, e.g. a menu of host actions. */
  tileActions?: (person: StagePerson) => ReactNode;
  /** In the bar above the videos, e.g. Raise hand or Chat. */
  toolbar?: ReactNode;
  /** Identities to show first, e.g. raised hands in their order. */
  priority?: readonly string[];
}

/**
 * T032.03/T041 on phones: speaker view (one stage, a strip of previews over
 * it) and gallery view, both in pages, a pin per tile, and a remote shared
 * screen on the stage (fitted, so text stays readable). When a share stops,
 * the layout falls back on the next render and a pin on it is dropped with a
 * notice. Pages adapt to the orientation (T032.04 rotation).
 */
export function NativeCallStage({
  facing,
  window: callWindow,
  media,
  slots = {},
  prioritizeShare,
}: {
  facing: "user" | "environment";
  /** The view kept by the call (it survives minimizing); own state without it. */
  window?: Pick<NativeStageState, "view" | "dispatch" | "memory">;
  media?: NativeStageState["media"];
  slots?: NativeStageSlots;
  prioritizeShare?: boolean;
}) {
  const [ownView, ownDispatch] = useReducer(stageViewReducer, initialStageView);
  const { view, dispatch } = callWindow ?? { view: ownView, dispatch: ownDispatch };
  const memory = callWindow?.memory;
  const { layout, people, refs, video, degraded, count, signals, width, height, ownQuality } = useNativeStage({
    view,
    dispatch,
    memory,
    media,
    priority: slots.priority,
    prioritizeShare,
  });

  const content = (key: string, preview: boolean) => (
    <NativeStageVideo
      person={people.get(key)!}
      trackRef={refs.get(key)!}
      showVideo={video.show.has(key)}
      facing={facing}
      layered={preview}
    />
  );
  const caption = (key: string) => {
    const person = people.get(key)!;
    return (
      <NativeTileCaption
        person={person}
        quality={signals.quality.get(person.identity)}
        pinned={layout.pinned === key}
        badge={slots.tileBadge?.(person)}
        actions={slots.tileActions?.(person)}
        onPin={() => dispatch({ type: "pin", key })}
      />
    );
  };
  const ring = (key: string) => {
    const person = people.get(key)!;
    return person.source === "camera" && person.identity === signals.active ? styles.talking : undefined;
  };

  const stagePerson = layout.stage ? people.get(layout.stage) : undefined;
  // One's own camera is a preview, never the stage, unless pinned.
  const ownOnly = !!stagePerson?.local && layout.pinned !== layout.stage;
  const stage = ownOnly ? undefined : layout.stage;
  const strip = ownOnly ? [layout.stage!, ...layout.strip] : layout.strip;
  const columns = galleryColumns(layout.gallery.length, width, height);
  const rows = Math.ceil(layout.gallery.length / columns);
  const own = qualityIndicator(ownQuality);
  return (
    <Box accessibilityLabel="Call video feeds" style={styles.root}>
      <Box style={styles.bar}>
        <Text style={styles.count}>
          {[count > 1 && `${count} people`, own?.weak && `You: ${own.label}`].filter(Boolean).join(" · ")}
        </Text>
        {slots.toolbar}
        {!layout.presentation && (["speaker", "gallery"] as const).map((value) => (
          <StageButton
            key={value}
            label={value === "speaker" ? "Speaker view" : "Gallery view"}
            text={value === "speaker" ? "Speaker" : "Gallery"}
            selected={view.mode === value}
            onPress={() => dispatch({ type: "mode", mode: value })}
          />
        ))}
      </Box>
      {degraded !== "none" && <Text style={styles.degraded}>{degradedLabel(degraded)}</Text>}
      {!!view.notice && (
        <Text style={styles.meta} accessibilityLiveRegion="polite">
          {view.notice}
        </Text>
      )}
      {layout.mode === "gallery" ? (
        <Box style={styles.gallery}>
          {layout.gallery.map((key) => (
            <Box key={key} style={[styles.galleryTile, { width: `${100 / columns}%`, height: `${100 / rows}%` }]}>
              <Box style={[styles.galleryFrame, ring(key)]}>
                {content(key, false)}
                {caption(key)}
              </Box>
            </Box>
          ))}
        </Box>
      ) : (
        <>
          <Box style={[styles.stage, stage && ring(stage)]}>
            {stage ? (
              <>
                {content(stage, false)}
                {caption(stage)}
              </>
            ) : (
              <Text style={styles.meta} accessibilityLiveRegion="polite">
                Waiting for someone to join
              </Text>
            )}
          </Box>
          {strip.length > 0 && (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.strip} contentContainerStyle={styles.previews}>
              {strip.map((key) => (
                <Box key={key} style={[styles.preview, ring(key)]}>
                  {content(key, true)}
                  {caption(key)}
                </Box>
              ))}
            </ScrollView>
          )}
        </>
      )}
      {layout.pages > 1 && !layout.presentation && (
        <Box style={styles.pages} accessibilityLabel="Video pages">
          <StageButton
            label="Previous page"
            text="‹"
            disabled={layout.page === 0}
            onPress={() => dispatch({ type: "page", page: layout.page - 1 })}
          />
          <Text style={styles.meta} accessibilityLiveRegion="polite">
            {pageLabel(layout)}
          </Text>
          <StageButton
            label="Next page"
            text="›"
            disabled={layout.page === layout.pages - 1}
            onPress={() => dispatch({ type: "page", page: layout.page + 1 })}
          />
        </Box>
      )}
    </Box>
  );
}

function StageButton({
  label,
  text,
  selected,
  disabled,
  onPress,
}: {
  label: string;
  text: string;
  selected?: boolean;
  disabled?: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected, disabled }}
      disabled={disabled}
      hitSlop={6}
      onPress={onPress}
      style={[styles.button, selected && styles.buttonOn, disabled && styles.buttonOff]}
    >
      <Text style={styles.buttonText}>{text}</Text>
    </Pressable>
  );
}

const styles = {
  root: { flex: 1, backgroundColor: mediaColors.stage },
  bar: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "flex-end", gap: space.xs, padding: space.xs },
  count: { color: mediaColors.muted, fontSize: 13, flexGrow: 1 },
  degraded: { color: mediaColors.label, backgroundColor: "#7A2E0E", textAlign: "center", paddingVertical: space.xs, fontSize: 13 },
  meta: { color: mediaColors.muted, textAlign: "center" },
  stage: { flex: 1, alignItems: "center", justifyContent: "center", overflow: "hidden" },
  talking: { borderWidth: 3, borderColor: "#F08A5D" },
  strip: { flexGrow: 0, paddingVertical: space.xs },
  previews: { flexGrow: 1, justifyContent: "flex-end", gap: space.sm, paddingHorizontal: space.sm },
  preview: { width: 112, height: 112, backgroundColor: mediaColors.stage, borderRadius: metrics.radius, overflow: "hidden" },
  gallery: { flex: 1, width: "100%", flexDirection: "row", flexWrap: "wrap" },
  galleryTile: { padding: 2 },
  galleryFrame: { flex: 1, borderRadius: metrics.radius, overflow: "hidden", backgroundColor: mediaColors.stage },
  pages: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: space.md, padding: space.xs },
  button: {
    minHeight: metrics.touch,
    minWidth: metrics.touch,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: space.sm,
    borderRadius: metrics.radius,
    backgroundColor: "rgba(255,255,255,0.14)",
  },
  buttonOn: { backgroundColor: "#A73C12" },
  buttonOff: { opacity: 0.4 },
  buttonText: { color: mediaColors.label, fontSize: 13 },
} as const;
