import { t } from '../../../i18n/i18n';

export type SessionSectionKind = 'pinned' | 'group' | 'time';

export interface GroupableSession {
  id: string;
  createdAt: number;
  updatedAt?: number;
  lastResponseAt?: number;
  pinned?: boolean;
  group?: string;
}

export interface SessionSection<T extends GroupableSession> {
  key: string;
  kind: SessionSectionKind;
  label: string;
  groupName?: string;
  items: T[];
}

const MS_PER_DAY = 86_400_000;

function getActivityTimestamp(session: GroupableSession): number {
  return session.lastResponseAt ?? session.updatedAt ?? session.createdAt;
}

function getLocalStartOfDay(timestamp: number): number {
  const date = new Date(timestamp);
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}

export function listSessionGroupNames<T extends GroupableSession>(
  sessions: readonly T[],
): string[] {
  const groups = new Set<string>();
  for (const session of sessions) {
    const trimmed = session.group?.trim();
    if (trimmed) {
      groups.add(trimmed);
    }
  }
  return Array.from(groups).sort((a, b) => a.localeCompare(b));
}

/**
 * Organizes sessions into collapsible sections:
 * 1. Pinned (`pinned === true`)
 * 2. User-defined groups (alphabetical)
 * 3. Local-calendar time buckets (Today / Yesterday / Last 7 days / Last 30 days / Older)
 */
export function buildSessionSections<T extends GroupableSession>(
  sessions: readonly T[],
  now: number = Date.now(),
): SessionSection<T>[] {
  const pinned: T[] = [];
  const grouped = new Map<string, T[]>();
  const timeBuckets: Record<'today' | 'yesterday' | 'week' | 'month' | 'older', T[]> = {
    today: [],
    yesterday: [],
    week: [],
    month: [],
    older: [],
  };

  const startOfToday = getLocalStartOfDay(now);
  const startOfYesterday = startOfToday - MS_PER_DAY;
  const startOfLast7Days = startOfToday - 6 * MS_PER_DAY;
  const startOfLast30Days = startOfToday - 29 * MS_PER_DAY;

  for (const session of sessions) {
    if (session.pinned) {
      pinned.push(session);
      continue;
    }

    const groupName = session.group?.trim();
    if (groupName) {
      let bucket = grouped.get(groupName);
      if (!bucket) {
        bucket = [];
        grouped.set(groupName, bucket);
      }
      bucket.push(session);
      continue;
    }

    const ts = getActivityTimestamp(session);
    if (ts >= startOfToday) {
      timeBuckets.today.push(session);
    } else if (ts >= startOfYesterday) {
      timeBuckets.yesterday.push(session);
    } else if (ts >= startOfLast7Days) {
      timeBuckets.week.push(session);
    } else if (ts >= startOfLast30Days) {
      timeBuckets.month.push(session);
    } else {
      timeBuckets.older.push(session);
    }
  }

  const sections: SessionSection<T>[] = [];
  if (pinned.length > 0) {
    sections.push({
      key: 'pinned',
      kind: 'pinned',
      label: t('chat.sessions.sectionPinned'),
      items: pinned,
    });
  }

  const sortedGroupNames = Array.from(grouped.keys()).sort((a, b) => a.localeCompare(b));
  for (const name of sortedGroupNames) {
    const items = grouped.get(name);
    if (items && items.length > 0) {
      sections.push({
        key: `group:${name}`,
        kind: 'group',
        label: name,
        groupName: name,
        items,
      });
    }
  }

  const timeDefs: Array<{ id: keyof typeof timeBuckets; key: string; label: string }> = [
    { id: 'today', key: 'time:today', label: t('chat.sessions.sectionToday') },
    { id: 'yesterday', key: 'time:yesterday', label: t('chat.sessions.sectionYesterday') },
    { id: 'week', key: 'time:week', label: t('chat.sessions.sectionLast7Days') },
    { id: 'month', key: 'time:month', label: t('chat.sessions.sectionLast30Days') },
    { id: 'older', key: 'time:older', label: t('chat.sessions.sectionOlder') },
  ];

  for (const def of timeDefs) {
    if (timeBuckets[def.id].length > 0) {
      sections.push({
        key: def.key,
        kind: 'time',
        label: def.label,
        items: timeBuckets[def.id],
      });
    }
  }

  return sections;
}
