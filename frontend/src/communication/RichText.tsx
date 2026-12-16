import { useMemo, type MouseEvent, type ReactNode } from 'react';
import {
  parseMessage,
  safeHref,
  type MentionTarget,
  type RichBlock,
  type RichDocument,
  type RichInline,
} from '../../../shared/communication/richText';
import { parseMessageLink, type MessageLinkTarget } from '../../../shared/communication/messageLink';
import './RichText.css';

type LinkTarget = Partial<MessageLinkTarget> & { conversationId: string; messageId: string };

/**
 * Connect 2.0 T021.01: renders the shared rich-text AST as React elements.
 * Nothing here interprets HTML: text is always a React text child, links are
 * re-checked with safeHref at render time, and a message link of this site
 * opens inside the app. data-rich marks each node for the shared parity cases.
 */
export function RichDocumentView({
  doc,
  onMessageLink,
}: {
  doc: RichDocument;
  onMessageLink?: (target: LinkTarget) => void;
}) {
  return <>{doc.blocks.map((block, index) => renderBlock(block, index, onMessageLink))}</>;
}

/** A message body: parses with the message's format and verified mentions. */
export default function RichText({
  body,
  format,
  mentions,
  onMessageLink,
  className = 'connect-rich',
}: {
  body: string;
  format?: string;
  mentions?: readonly MentionTarget[];
  onMessageLink?: (target: LinkTarget) => void;
  className?: string;
}) {
  // Callers build the mention list on every render; key the memo on its
  // content so a re-render with the same message does not parse again.
  const mentionKey = (mentions ?? []).map((m) => `${m.userId}\u0000${m.name}`).join('\n');
  const doc = useMemo(() => parseMessage(body, { format, mentions }), [body, format, mentionKey]);
  return (
    <div className={className} dir="auto">
      <RichDocumentView doc={doc} onMessageLink={onMessageLink} />
    </div>
  );
}

function renderBlock(block: RichBlock, key: number, onMessageLink?: (target: LinkTarget) => void): ReactNode {
  const inline = (nodes: RichInline[]) => nodes.map((node, index) => renderInline(node, index, onMessageLink));
  switch (block.type) {
    case 'paragraph':
      return (
        <p key={key} data-rich="paragraph">
          {inline(block.children)}
        </p>
      );
    case 'quote':
      return (
        <blockquote key={key} data-rich="quote">
          {inline(block.children)}
        </blockquote>
      );
    case 'list': {
      const items = block.items.map((item, index) => (
        <li key={index} data-rich="item">
          {inline(item)}
        </li>
      ));
      return block.ordered ? (
        <ol key={key} data-rich="olist" data-rich-attr={String(block.start)} start={block.start}>
          {items}
        </ol>
      ) : (
        <ul key={key} data-rich="list">
          {items}
        </ul>
      );
    }
    case 'code_block':
      return (
        <pre key={key} data-rich="code_block">
          <code>{block.text}</code>
        </pre>
      );
  }
}

function renderInline(node: RichInline, key: number, onMessageLink?: (target: LinkTarget) => void): ReactNode {
  const children = (nodes: RichInline[]) => nodes.map((child, index) => renderInline(child, index, onMessageLink));
  switch (node.type) {
    case 'text':
      return node.text;
    case 'break':
      return <br key={key} data-rich="break" />;
    case 'bold':
      return (
        <strong key={key} data-rich="bold">
          {children(node.children)}
        </strong>
      );
    case 'italic':
      return (
        <em key={key} data-rich="italic">
          {children(node.children)}
        </em>
      );
    case 'strike':
      return (
        <s key={key} data-rich="strike">
          {children(node.children)}
        </s>
      );
    case 'code':
      return (
        <code key={key} data-rich="code">
          {node.text}
        </code>
      );
    case 'mention':
      return (
        <span key={key} className="connect-rich-mention" data-rich="mention" data-rich-attr={node.userId || '*'}>
          {node.text}
        </span>
      );
    case 'link': {
      const href = safeHref(node.href);
      if (!href) return node.text;
      const target = typeof window === 'undefined' ? null : parseMessageLink(href, window.location.origin);
      const open = (event: MouseEvent<HTMLAnchorElement>) => {
        if (!target || !onMessageLink) return;
        event.preventDefault();
        onMessageLink(target);
      };
      return (
        <a
          key={key}
          data-rich="link"
          data-rich-attr={href}
          href={href}
          target={target ? undefined : '_blank'}
          rel={target ? undefined : 'noopener noreferrer nofollow ugc'}
          title={href}
          onClick={open}
        >
          {/* Isolate the label and host so neither can reorder the other. */}
          <bdi>{node.text}</bdi>
          {node.labeled && (
            <span className="connect-rich-host" data-rich="host" data-rich-attr={node.host}>
              {' ('}
              <bdi>{node.host}</bdi>
              {')'}
            </span>
          )}
        </a>
      );
    }
  }
}
