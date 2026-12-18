// T019.04: the collapsible Connect navigation (favorites, spaces, categories,
// channels, groups, direct messages). Order and grouping come from the shared
// buildConnectNav; rights come from the server's navigation snapshot.
import type { ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { ChevronDown, ChevronRight, Plus, Settings2, Star } from 'lucide-react';
import type { NavSection } from '../../../shared/communication/spaces';
import type { Conversation } from './types';

export interface ConnectNavProps {
  sections: NavSection<Conversation>[];
  renderRoom: (room: Conversation) => ReactNode;
  onToggle: (key: string, collapsed: boolean) => void;
  onManageSpace?: (spaceId: string) => void;
  onCreateChannel?: (spaceId: string, categoryId?: string) => void;
}

export default function ConnectNav(props: ConnectNavProps) {
  return (
    <>
      {props.sections.map((section) => (
        <NavGroup key={section.key} section={section} depth={0} {...props} />
      ))}
    </>
  );
}

function NavGroup({
  section,
  depth,
  renderRoom,
  onToggle,
  onManageSpace,
  onCreateChannel,
}: ConnectNavProps & { section: NavSection<Conversation>; depth: number }) {
  const count =
    section.rooms.length + section.children.reduce((n, c) => n + c.rooms.length, 0);
  const headingId = `connect-nav-${section.key.replace(/[^A-Za-z0-9_-]/g, '-')}`;
  return (
    <section
      className={`connect-nav-section connect-nav-${section.kind} connect-nav-depth-${depth}`}
      aria-labelledby={headingId}
    >
      <div className="connect-nav-heading">
        <Button
          id={headingId}
          className="connect-nav-toggle"
          aria-expanded={!section.collapsed}
          onClick={() => onToggle(section.key, !section.collapsed)}
        >
          {section.collapsed ? (
            <ChevronRight size={15} aria-hidden="true" />
          ) : (
            <ChevronDown size={15} aria-hidden="true" />
          )}
          {section.kind === 'favorites' && <Star size={14} aria-hidden="true" />}
          {section.icon && (
            <span className="connect-nav-icon" aria-hidden="true">
              {section.icon}
            </span>
          )}
          <span className="connect-nav-title">{section.title}</span>
          {section.collapsed && count > 0 && (
            <span className="connect-nav-count" aria-label={`${count} conversations hidden`}>
              {count}
            </span>
          )}
        </Button>
        {section.kind === 'space' && section.canManage && onManageSpace && (
          <Button
            className="connect-icon connect-nav-action"
            aria-label={`Manage space ${section.title}`}
            title="Manage space"
            onClick={() => onManageSpace(section.spaceId!)}
          >
            <Settings2 size={15} />
          </Button>
        )}
        {(section.kind === 'space' || section.kind === 'category') &&
          section.canCreateChannel &&
          onCreateChannel && (
            <Button
              className="connect-icon connect-nav-action"
              aria-label={`New channel in ${section.title}`}
              title="New channel"
              onClick={() => onCreateChannel(section.spaceId!, section.categoryId)}
            >
              <Plus size={15} />
            </Button>
          )}
      </div>
      {!section.collapsed && (
        <div className="connect-nav-items">
          {section.rooms.map(renderRoom)}
          {section.children.map((child) => (
            <NavGroup
              key={child.key}
              section={child}
              depth={depth + 1}
              sections={[]}
              renderRoom={renderRoom}
              onToggle={onToggle}
              onManageSpace={onManageSpace}
              onCreateChannel={onCreateChannel}
            />
          ))}
        </div>
      )}
    </section>
  );
}
