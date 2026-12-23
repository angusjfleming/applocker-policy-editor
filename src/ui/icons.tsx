import {
  AppWindow,
  BadgeCheck,
  CircleQuestionMark,
  FileCode,
  Fingerprint,
  Folder,
  Library,
  type LucideIcon,
  Package,
  Shapes,
  Store,
} from 'lucide-react';
import type { Rule, RuleCollection } from '../policy/policy';

const TYPE_ICONS: Record<string, LucideIcon> = {
  Exe: AppWindow,
  Msi: Package,
  Script: FileCode,
  Appx: Store,
  Dll: Library,
};

const KIND_ICONS = { path: Folder, publisher: BadgeCheck, hash: Fingerprint };

/** What Windows does with a type's rules. The app colours each type by this. */
export function effectOf(collection: RuleCollection | null): 'off' | 'audit' | 'blocking' {
  if (collection?.isEnforced) return 'blocking';
  return collection?.mode === 'AuditOnly' ? 'audit' : 'off';
}

export function TypeIcon({ type, size }: { type: string; size: number }) {
  const Icon = TYPE_ICONS[type] ?? Shapes;
  return <Icon size={size} aria-hidden />;
}

export function KindIcon({ rule }: { rule: Rule }) {
  const Icon = rule.condition ? KIND_ICONS[rule.condition.kind] : CircleQuestionMark;
  return <Icon size={16} aria-hidden />;
}
