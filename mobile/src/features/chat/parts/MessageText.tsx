import type { ReactNode } from "react";
import { Linking, Platform, StyleSheet, Text, View } from "react-native";
import {
  parseMessage,
  safeHref,
  type MentionTarget,
  type RichBlock,
  type RichDocument,
  type RichInline,
} from "../../../../../shared/communication/richText";
import { parseMessageLink, type MessageLinkTarget } from "../../../../../shared/communication/messageLink";
import { border, color, font, radius, space, text } from "../../../ui/theme";
import type { BubbleAction } from "./Bubble";
import { isBigEmoji } from "./bigEmoji";

export type LinkTarget = Partial<MessageLinkTarget> & { conversationId: string; messageId: string };

export type LinkOptions = {
  server?: string; // address of the company server: a link to one of its messages opens inside the app
  onMessageLink?: (target: LinkTarget) => void;
  onLinkFailed?: () => void; // the phone has no app for this link
};

export type MessageTextProps = LinkOptions & {
  body: string;
  format?: string; // "connect.rich.v1", or nothing for plain text
  mentions?: readonly MentionTarget[]; // people the server has confirmed
  own?: boolean; // light text on my own charcoal bubble
};

// The words of a message. Nothing in them is ever run: every text stays text, and every link is checked
// again when it is drawn and when it is pressed.
export function MessageText({ body, format, mentions, ...options }: MessageTextProps) {
  if (isBigEmoji(body)) {
    return (
      <Text testID="big-emoji" style={text.emojiBig}>
        {body.trim()}
      </Text>
    );
  }
  return (
    <View style={styles.root}>
      <RichDocumentView doc={parseMessage(body, { format, mentions })} {...options} />
    </View>
  );
}

type DrawOptions = LinkOptions & { own?: boolean };

// testID `rich-<type>|<attr>` marks each node for the cases that the web app has too
export function RichDocumentView({ doc, ...options }: { doc: RichDocument } & DrawOptions) {
  return <>{doc.blocks.map((block, index) => drawBlock(block, index, options))}</>;
}

// A bubble is one button for the screen reader, so the links in it are offered as actions
export function linkActions(body: string, format: string | undefined, options: LinkOptions): BubbleAction[] {
  const found = new Map<string, string>(); // address, words
  const collect = (nodes: readonly RichInline[]) => {
    for (const node of nodes) {
      if (node.type === "link") {
        const href = safeHref(node.href);
        if (href) found.set(href, href.startsWith("mailto:") ? `Write to ${href.slice(7)}` : `Open the link to ${node.host}`);
      } else if ("children" in node) collect(node.children);
    }
  };
  for (const block of parseMessage(body, { format }).blocks) {
    if (block.type === "list") block.items.forEach(collect);
    else if (block.type !== "code_block") collect(block.children);
  }
  return [...found].map(([href, label], index) => ({
    name: `link-${index}`,
    label,
    onPress: () => openLink(href, options),
  }));
}

function openLink(href: string, { server, onMessageLink, onLinkFailed }: LinkOptions) {
  const safe = safeHref(href);
  if (!safe) return;
  const target = server ? parseMessageLink(safe, server) : null;
  if (target && onMessageLink) onMessageLink(target);
  else Linking.openURL(safe).catch(() => onLinkFailed?.());
}

const id = (type: string, attr?: string) => (attr === undefined ? `rich-${type}` : `rich-${type}|${attr}`);

function drawBlock(block: RichBlock, key: number, options: DrawOptions): ReactNode {
  const inline = (nodes: RichInline[]) => nodes.map((node, index) => drawInline(node, index, options));
  const words = [styles.words, options.own && styles.wordsOwn];
  switch (block.type) {
    case "paragraph":
      return (
        <Text key={key} testID={id("paragraph")} style={words}>
          {inline(block.children)}
        </Text>
      );
    case "quote":
      return (
        <View key={key} style={[styles.quote, options.own && styles.quoteOwn]}>
          <Text testID={id("quote")} style={words}>
            {inline(block.children)}
          </Text>
        </View>
      );
    case "list":
      return (
        <View key={key} testID={block.ordered ? id("olist", String(block.start)) : id("list")} style={styles.list}>
          {block.items.map((item, index) => (
            <View key={index} style={styles.item}>
              <Text testID={id("marker")} style={[words, styles.marker]}>
                {block.ordered ? `${block.start + index}.` : "\u2022"}
              </Text>
              <Text testID={id("item")} style={[words, styles.itemWords]}>
                {inline(item)}
              </Text>
            </View>
          ))}
        </View>
      );
    case "code_block":
      return (
        <View key={key} style={[styles.codeBlock, options.own && styles.codeOwn]}>
          <Text testID={id("code_block")} style={[words, styles.codeBlockWords]}>
            {block.text}
          </Text>
        </View>
      );
  }
}

// Marks around a label and its address, so that neither can turn the direction of the other
function isolate(words: string) {
  return (
    <>
      <Text testID={id("marker")}>{"\u2068"}</Text>
      {words}
      <Text testID={id("marker")}>{"\u2069"}</Text>
    </>
  );
}

function drawInline(node: RichInline, key: number, options: DrawOptions): ReactNode {
  const children = (nodes: RichInline[]) => nodes.map((child, index) => drawInline(child, index, options));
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
        <Text key={key} testID={id("code")} style={[styles.code, options.own && styles.codeOwn]}>
          {node.text}
        </Text>
      );
    case "mention":
      return (
        <Text key={key} testID={id("mention", node.userId || "*")} style={styles.bold}>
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
          style={styles.link}
          onPress={() => openLink(href, options)}
        >
          {isolate(node.text)}
          {/* A label can lie, so its real address always stands beside it */}
          {node.labeled && (
            <Text testID={id("host", node.host)}>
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
// The font of the app has no slanted letters. Android slants them itself, an iPhone needs its own font for it
const slanted = Platform.OS === "ios" ? { fontFamily: "System", fontStyle: "italic" as const } : { fontStyle: "italic" as const };

const styles = StyleSheet.create({
  root: { gap: space.xs },
  words: { ...text.message, color: color.ink },
  wordsOwn: { color: color.onBar },
  bold: { fontFamily: font.bold },
  italic: slanted,
  strike: { textDecorationLine: "line-through" },
  link: { textDecorationLine: "underline" },
  code: { fontFamily: mono, backgroundColor: color.soft },
  codeBlock: { padding: space.sm, borderRadius: radius.tick, backgroundColor: color.soft },
  codeBlockWords: { fontFamily: mono },
  codeOwn: { backgroundColor: color.barRaised },
  quote: { paddingLeft: space.sm, borderLeftWidth: border.callTile, borderLeftColor: color.control },
  quoteOwn: { borderLeftColor: color.onBarSub },
  list: { gap: space.xxs },
  item: { flexDirection: "row", gap: space.snug },
  marker: { minWidth: space.lg, textAlign: "right" },
  itemWords: { flexShrink: 1 },
});
