import type { ReactNode } from "react";
import { Linking, Platform, type StyleProp, type TextStyle } from "react-native";
import { Text, Box as View } from "./GluestackUI";
import {
  parseMessage,
  safeHref,
  type MentionTarget,
  type RichBlock,
  type RichDocument,
  type RichInline,
} from "../../shared/communication/richText";
import { parseMessageLink, type MessageLinkTarget } from "../../shared/communication/messageLink";
import { colors, space } from "./mobileTheme";

type LinkTarget = Partial<MessageLinkTarget> & { conversationId: string; messageId: string };

interface Options {
  /** The company server origin; a message link of this server opens in the app. */
  server?: string;
  onMessageLink?: (target: LinkTarget) => void;
  textStyle?: StyleProp<TextStyle>;
}

/**
 * Connect 2.0 T021.01: renders the shared rich-text AST as React Native Text
 * spans. Nothing is interpreted as markup: text is always a Text child, links
 * are re-checked with safeHref when rendered and when pressed, and a message
 * link of this server opens inside the app. testID `rich-<type>|<attr>` marks
 * each node for the shared parity cases (data-testid under react-native-web).
 */
export function RichDocumentView({ doc, ...options }: { doc: RichDocument } & Options) {
  return <>{doc.blocks.map((block, index) => renderBlock(block, index, options))}</>;
}

/** A message body: parses with the message's format and verified mentions. */
export default function RichText({
  body,
  format,
  mentions,
  ...options
}: {
  body: string;
  format?: string;
  mentions?: readonly MentionTarget[];
} & Options) {
  const doc = parseMessage(body, { format, mentions });
  return (
    <View style={styles.root}>
      <RichDocumentView doc={doc} {...options} />
    </View>
  );
}

const id = (type: string, attr?: string) => (attr === undefined ? `rich-${type}` : `rich-${type}|${attr}`);

function renderBlock(block: RichBlock, key: number, options: Options): ReactNode {
  const inline = (nodes: RichInline[]) => nodes.map((node, index) => renderInline(node, index, options));
  switch (block.type) {
    case "paragraph":
      return (
        <Text key={key} testID={id("paragraph")} selectable style={[styles.text, options.textStyle]}>
          {inline(block.children)}
        </Text>
      );
    case "quote":
      return (
        <View key={key} style={styles.quote}>
          <Text testID={id("quote")} selectable style={[styles.text, options.textStyle, styles.quoteText]}>
            {inline(block.children)}
          </Text>
        </View>
      );
    case "list":
      return (
        <View
          key={key}
          testID={block.ordered ? id("olist", String(block.start)) : id("list")}
          accessibilityRole="list"
          style={styles.list}
        >
          {block.items.map((item, index) => (
            <View key={index} style={styles.item}>
              <Text testID={id("marker")} accessible={false} style={[styles.text, options.textStyle, styles.marker]}>
                {block.ordered ? `${block.start + index}.` : "\u2022"}
              </Text>
              <Text testID={id("item")} selectable style={[styles.text, options.textStyle, styles.itemText]}>
                {inline(item)}
              </Text>
            </View>
          ))}
        </View>
      );
    case "code_block":
      return (
        <View key={key} style={styles.codeBlock}>
          <Text testID={id("code_block")} selectable style={[styles.text, styles.mono]}>
            {block.text}
          </Text>
        </View>
      );
  }
}

function openLink(href: string, options: Options) {
  // Re-check on press: the AST could have been built by older code.
  const safe = safeHref(href);
  if (!safe) return;
  const target = options.server ? parseMessageLink(safe, options.server) : null;
  if (target && options.onMessageLink) options.onMessageLink(target);
  else void Linking.openURL(safe).catch(() => {});
}

/** Wraps text in FSI/PDI isolate marks; the marks are markers, not content. */
function isolate(text: string) {
  return (
    <>
      <Text testID={id("marker")}>{"\u2068"}</Text>
      {text}
      <Text testID={id("marker")}>{"\u2069"}</Text>
    </>
  );
}

function renderInline(node: RichInline, key: number, options: Options): ReactNode {
  const children = (nodes: RichInline[]) => nodes.map((child, index) => renderInline(child, index, options));
  switch (node.type) {
    case "text":
      return node.text;
    case "break":
      return (
        <Text key={key} testID={id("break")}>
          {"\n"}
        </Text>
      );
    case "bold":
      return (
        <Text key={key} testID={id("bold")} style={styles.bold}>
          {children(node.children)}
        </Text>
      );
    case "italic":
      return (
        <Text key={key} testID={id("italic")} style={styles.italic}>
          {children(node.children)}
        </Text>
      );
    case "strike":
      return (
        <Text key={key} testID={id("strike")} style={styles.strike}>
          {children(node.children)}
        </Text>
      );
    case "code":
      return (
        <Text key={key} testID={id("code")} style={styles.code}>
          {node.text}
        </Text>
      );
    case "mention":
      return (
        <Text key={key} testID={id("mention", node.userId || "*")} style={styles.mention}>
          {node.text}
        </Text>
      );
    case "link": {
      const href = safeHref(node.href);
      if (!href) return node.text;
      return (
        <Text
          key={key}
          testID={id("link", href)}
          accessibilityRole="link"
          accessibilityHint={node.labeled ? `Opens ${node.host}` : undefined}
          style={styles.link}
          onPress={() => openLink(href, options)}
        >
          {/* First-strong isolates keep a label and its host from reordering each other. */}
          {isolate(node.text)}
          {node.labeled && (
            <Text testID={id("host", node.host)} style={styles.host}>
              {" ("}
              {isolate(node.host)}
              {")"}
            </Text>
          )}
        </Text>
      );
    }
  }
}

const mono = Platform.OS === "ios" ? "Menlo" : "monospace";

// Plain style objects (no StyleSheet.create) keep test hosts minimal.
const styles = {
  root: { gap: space.xs },
  text: { color: colors.text, fontSize: 16, lineHeight: 22 },
  bold: { fontWeight: "700" },
  italic: { fontStyle: "italic" },
  strike: { textDecorationLine: "line-through" },
  code: { fontFamily: mono, backgroundColor: colors.surfaceMuted },
  mono: { fontFamily: mono, fontSize: 14, lineHeight: 20 },
  codeBlock: { backgroundColor: colors.surfaceMuted, borderRadius: 6, padding: space.sm },
  quote: { borderLeftWidth: 3, borderLeftColor: colors.border, paddingLeft: space.sm },
  quoteText: { color: colors.secondary },
  list: { gap: 2 },
  item: { flexDirection: "row", gap: space.xs },
  marker: { minWidth: 18, textAlign: "right" },
  itemText: { flex: 1 },
  mention: { color: colors.accent, fontWeight: "600" },
  link: { color: colors.accent, textDecorationLine: "underline" },
  host: { color: colors.secondary, textDecorationLine: "none" },
} as const;
