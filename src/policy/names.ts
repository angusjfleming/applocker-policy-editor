import type { Condition, PublisherCondition } from './conditions';
import type { Rule } from './policy';

const TYPE_NAMES: Record<string, { title: string; plural: string }> = {
  Exe: { title: 'Programs', plural: 'programs' },
  Msi: { title: 'Installers', plural: 'installers' },
  Script: { title: 'Scripts', plural: 'scripts' },
  Appx: { title: 'Store apps', plural: 'Store apps' },
  Dll: { title: 'DLLs (advanced)', plural: 'DLLs' },
};

export function typeTitle(type: string): string {
  return TYPE_NAMES[type]?.title ?? type;
}

export function typePlural(type: string): string {
  return TYPE_NAMES[type]?.plural ?? `${type} files`;
}

export function modeName(mode: string): string {
  switch (mode) {
    case 'Enabled':
      return 'Enabled';
    case 'AuditOnly':
      return 'Audit only';
    case 'NotConfigured':
      return 'Not configured';
    default:
      return mode;
  }
}

/** What Windows does with a rule type in this mode. */
export function explainMode(mode: string, type: string, ruleCount: number): string {
  const files = typePlural(type);
  if (mode === 'AuditOnly') {
    return `Nothing is blocked. Windows records which ${files} the rules would have blocked.`;
  }
  if (mode === 'Enabled') {
    if (type === 'Script') {
      // Windows records PowerShell scripts as blocked all the same:
      // https://learn.microsoft.com/en-us/windows/security/application-security/application-control/app-control-for-business/applocker/script-rules-in-applocker
      return 'Windows blocks scripts that no rule allows. PowerShell scripts (.ps1) are only partly blocked: they still run, but in Constrained Language Mode.';
    }
    return `Windows blocks ${files} that no rule allows.`;
  }
  return ruleCount > 0
    ? `Despite the name, Windows still enforces these rules, unless another policy says otherwise. Choose Audit only or Enabled to be clear.`
    : `There are no rules, so Windows doesn't restrict ${files} here.`;
}

export function ruleName(rule: Rule): string {
  return rule.name.trim() || '(No name)';
}

export function kindName(rule: Rule): string {
  switch (rule.condition?.kind) {
    case 'path':
      return 'Path';
    case 'publisher':
      return 'Publisher';
    case 'hash':
      return 'File hash';
    default:
      return 'Unknown';
  }
}

export function describeCondition(condition: Condition | null): string {
  switch (condition?.kind) {
    case 'path':
      return condition.path === '*' || condition.path === '*.*' ? 'Any location' : condition.path;
    case 'publisher':
      return describePublisher(condition);
    case 'hash':
      return condition.hashes.length === 1 ? condition.hashes[0]!.fileName : `${condition.hashes.length} files`;
    default:
      return "Something this app doesn't recognise";
  }
}

function describePublisher(p: PublisherCondition): string {
  const parts = [p.publisher === '*' ? 'Any signed publisher' : organisationName(p.publisher)];
  if (p.product !== '*') parts.push(p.product);
  if (p.binary !== '*') parts.push(p.binary);
  if (p.lowVersion !== '*' || p.highVersion !== '*') {
    if (p.lowVersion === '*') parts.push(`up to version ${p.highVersion}`);
    else if (p.highVersion === '*') parts.push(`version ${p.lowVersion} or later`);
    else if (p.lowVersion === p.highVersion) parts.push(`version ${p.lowVersion} only`);
    else parts.push(`versions ${p.lowVersion} to ${p.highVersion}`);
  }
  return parts.join(', ');
}

/** "O=VENDOR X LTD, L=LONDON, C=GB" becomes "VENDOR X LTD". */
export function organisationName(publisher: string): string {
  // Names can contain commas, as in "O=ANTHROPIC, PBC, L=SAN FRANCISCO", so stop only at the next label.
  const match = /(?:^|,)\s*O=(?:"([^"]+)"|(.+?)(?=,\s*[A-Z.\d]+=|$))/i.exec(publisher);
  const commonName = /^CN=(.+?)(?=,\s*[A-Z.\d]+=|$)/i.exec(publisher);
  return (match?.[1] ?? match?.[2] ?? commonName?.[1] ?? publisher).trim();
}
