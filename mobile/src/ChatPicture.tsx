import { useEffect, useState } from "react";
import { StyleSheet } from "react-native";
import { Image, Text, Box } from "./GluestackUI";
import { File, Paths } from "expo-file-system";
import { randomUUID } from "expo-crypto";
import { chatMediaPath, type MessageImage } from "../../shared/communication/media";
import { client } from "./client";
import { colors, metrics, space } from "./mobileTheme";

export default function ChatPicture({ company, conversation, image, thumbnail }: {
  company: string;
  conversation: string;
  image: MessageImage;
  thumbnail?: boolean;
}) {
  const [uri, setUri] = useState("");
  const [failed, setFailed] = useState(false);
  const path = chatMediaPath(company, conversation, image.id, "preview");

  useEffect(() => {
    let active = true;
    const generation = client.generation;
    const suffix = image.fileName.match(/\.(jpe?g|png|webp)$/i)?.[0] ?? "";
    const target = new File(Paths.cache, `chat-picture-${randomUUID()}${suffix}`);
    const remove = () => {
      if (target.exists) target.delete();
    };
    void File.downloadFileAsync(`${client.endpoint}/api${path}`, target, {
      headers: { Authorization: `Bearer ${client.token}` },
    }).then((result) => {
      if (active && generation === client.generation) setUri(result.uri);
      else remove();
    }).catch(() => {
      remove();
      if (active) setFailed(true);
    });
    return () => {
      active = false;
      remove();
    };
  }, [path, image.fileName]);

  return (
    <Box style={[styles.frame, thumbnail ? styles.thumbnail : styles.full]}>
      {uri && !failed ? (
        <Image
          accessibilityLabel="Shared image"
          accessible
          source={{ uri }}
          style={StyleSheet.absoluteFill}
          resizeMode="contain"
          onError={() => setFailed(true)}
        />
      ) : (
        <Text style={styles.status}>{failed ? "Image preview unavailable" : "Loading image…"}</Text>
      )}
    </Box>
  );
}

const styles = StyleSheet.create({
  frame: {
    alignItems: "center",
    justifyContent: "center",
    alignSelf: "stretch",
    backgroundColor: colors.surfaceMuted,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: metrics.radius,
    overflow: "hidden",
    minHeight: metrics.touch,
  },
  thumbnail: { width: 228, maxWidth: "100%", aspectRatio: 4 / 3 },
  full: { flex: 1 },
  status: { color: colors.secondary, padding: space.sm, textAlign: "center" },
});
