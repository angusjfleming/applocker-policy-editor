import type { Condition, PublisherCondition } from './conditions';
import type { Rule } from './policy';

/**
 * The file types are the ones Microsoft lists for each rule collection:
 * https://learn.microsoft.com/en-us/windows/security/application-security/application-control/app-control-for-business/applocker/working-with-applocker-rules#rule-collections
 */
const TYPE_NAMES: Record<string, { title: string; plural: string; fileTypes: string }> = {
  Exe: { title: 'Programs', plural: 'programs', fileTypes: '.exe, .com' },
  Msi: { title: 'Installers', plural: 'installers', fileTypes: '.msi, .msp, .mst' },
  Script: { title: 'Scripts', plural: 'scripts', fileTypes: '.ps1, .bat, .cmd, .vbs, .js' },
  Appx: { title: 'Store apps', plural: 'Store apps', fileTypes: '.appx, .msix' },
  Dll: { title: 'DLLs (advanced)', plural: 'DLLs', fileTypes: '.dll, .ocx' },
};

export function typeTitle(type: string): string {
  return TYPE_NAMES[type]?.title ?? type;
}

export function typePlural(type: string): string {
  return TYPE_NAMES[type]?.plural ?? `${type} files`;
}

/** The file types a rule type covers, such as ".exe, .com". Null for a rule type this app doesn't know. */
export function fileTypes(type: string): string | null {
  return TYPE_NAMES[type]?.fileTypes ?? null;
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

/** What Windows does with a rule type in this mode, with a line for each sentence. */
export function explainMode(mode: string, type: string, ruleCount: number): string {
  const files = typePlural(type);
  if (mode === 'AuditOnly') {
    return `Nothing is blocked.\nThe event log shows which ${files} Enabled mode blocks.`;
  }
  if (mode === 'Enabled') {
    if (type === 'Script') {
      // Windows records PowerShell scripts as blocked all the same:
      // https://learn.microsoft.com/en-us/windows/security/application-security/application-control/app-control-for-business/applocker/script-rules-in-applocker
      return 'Windows blocks scripts that no rule allows.\nBlocked PowerShell scripts (.ps1) still run, but in Constrained Language Mode.';
    }
    return `Windows blocks ${files} that no rule allows.`;
  }
  return ruleCount > 0
    ? 'Windows still enforces these rules, unless a different policy sets the mode.\nChoose Audit only or Enabled.'
    : `There are no rules, so this policy does not restrict ${files}.`;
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
      return 'Not recognised by this app';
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
