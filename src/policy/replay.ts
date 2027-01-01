import { accountName } from './accounts';
import type { Condition, HashCondition, PathCondition, PublisherCondition } from './conditions';
import { compareVersions, isValidVersion, parseVersion } from './coverage';
import { type LoggedApp, LOST_CHARACTER } from './events';
import { ruleName, typePlural } from './names';
import { EVERYONE, type PolicyDocument, type Rule } from './policy';

export type Outcome = 'blocked' | 'unsure' | 'allowed';

/** What the policy would do with a logged app once its rules are enforced. */
export interface Verdict {
  outcome: Outcome;
  reason: string;
  /** The rule that decides it, or the one that can't be judged. */
  rule: Rule | null;
}

/** Whether a user belongs to a group. Anything not listed is unknown. */
export type Memberships = ReadonlyMap<string, boolean>;

export const membershipKey = (user: string, group: string) => `${user.toUpperCase()} ${group.toUpperCase()}`;

/** Why something can't be judged. Null means it can. */
type Doubt = string | null;
type Answer = { matches: true | false } | { matches: 'unsure'; doubt: string };

const YES: Answer = { matches: true };
const NO: Answer = { matches: false };
const unsure = (doubt: string): Answer => ({ matches: 'unsure', doubt });

const ADMINISTRATORS = 'S-1-5-32-544';
const SERVICE_ACCOUNTS = new Set(['S-1-5-18', 'S-1-5-19', 'S-1-5-20']);

/**
 * Works out what a policy would do with each app in an event log. Anything that depends on
 * something the log leaves out is reported as unsure, never as allowed.
 *
 * Deny rules win, then allow rules, and everything else is blocked:
 * https://learn.microsoft.com/en-us/windows/security/application-security/application-control/app-control-for-business/applocker/working-with-applocker-rules
 */
export function replay(policy: PolicyDocument, apps: LoggedApp[], memberships: Memberships): Map<LoggedApp, Verdict> {
  const judges = new Map<string, (app: LoggedApp) => Verdict>();
  return new Map(
    apps.map((app) => {
      let judge = judges.get(app.type);
      if (!judge) {
        judge = judgeFor(policy, app.type, memberships);
        judges.set(app.type, judge);
      }
      return [app, judge(app)];
    }),
  );
}

/** Groups and other accounts whose rules matter for the logged apps, apart from Everyone. */
export function accountsToAsk(policy: PolicyDocument, apps: LoggedApp[]): string[] {
  const types = new Set(apps.map((app) => app.type));
  const sids = policy.collections
    .filter((collection) => types.has(collection.type))
    .flatMap((collection) => collection.rules.map((rule) => rule.sid.toUpperCase()));
  return [...new Set(sids)].filter((sid) => sid !== EVERYONE);
}

function judgeFor(policy: PolicyDocument, type: string, memberships: Memberships): (app: LoggedApp) => Verdict {
  const collection = policy.findCollection(type);
  const rules = collection?.rules ?? [];
  const hasUnknownRules = Array.from(collection?.element.children ?? []).some(
    (item) => item.localName !== 'RuleCollectionExtensions' && !rules.some((rule) => rule.element === item),
  );

  if (rules.length === 0) {
    const verdict = withoutRules(policy, type, collection?.mode === 'Enabled', hasUnknownRules);
    return () => verdict;
  }

  const denies = rules.filter((rule) => rule.action === 'Deny');
  const allows = rules.filter((rule) => rule.action === 'Allow');

  return (app) => {
    const deny = strongestMatch(denies, app, memberships);
    if (deny?.doubt === null) {
      return { outcome: 'blocked', reason: `“${ruleName(deny.rule)}” denies it.`, rule: deny.rule };
    }
    if (hasUnknownRules) {
      return {
        outcome: 'unsure',
        reason: `The policy has ${typePlural(type)} rules that this app does not recognise.`,
        rule: null,
      };
    }

    const allow = strongestMatch(allows, app, memberships);
    if (allow?.doubt === null) {
      return deny
        ? { outcome: 'unsure', reason: `“${ruleName(deny.rule)}” possibly denies it. ${deny.doubt}`, rule: deny.rule }
        : { outcome: 'allowed', reason: `“${ruleName(allow.rule)}” allows it.`, rule: allow.rule };
    }
    if (allow) {
      return { outcome: 'unsure', reason: `“${ruleName(allow.rule)}” possibly allows it. ${allow.doubt}`, rule: allow.rule };
    }
    if (SERVICE_ACCOUNTS.has(app.user.toUpperCase())) {
      return {
        outcome: 'unsure',
        reason: 'No rule allows it, but it ran as a Windows service. AppLocker usually ignores services.',
        rule: null,
      };
    }
    return { outcome: 'blocked', reason: 'No rule allows it.', rule: null };
  };
}

function withoutRules(policy: PolicyDocument, type: string, isEnabled: boolean, hasUnknownRules: boolean): Verdict {
  const files = typePlural(type);
  if (hasUnknownRules) {
    return { outcome: 'unsure', reason: `The policy has ${files} rules that this app does not recognise.`, rule: null };
  }
  // Windows reports this as event 8027.
  if (type === 'Appx' && (policy.findCollection('Exe')?.rules.length ?? 0) > 0) {
    return {
      outcome: 'blocked',
      reason: 'The policy has rules for programs but none for Store apps, so Windows blocks every Store app.',
      rule: null,
    };
  }
  if (isEnabled) {
    return { outcome: 'unsure', reason: `Rules for ${files} are Enabled, but there are none.`, rule: null };
  }
  return { outcome: 'allowed', reason: `The policy has no rules for ${files}, so it does not restrict them.`, rule: null };
}

/** The first rule that certainly matches, or failing that the first that might. */
function strongestMatch(rules: Rule[], app: LoggedApp, memberships: Memberships): { rule: Rule; doubt: Doubt } | null {
  let possible: { rule: Rule; doubt: Doubt } | null = null;
  for (const rule of rules) {
    const answer = ruleMatches(rule, app, memberships);
    if (answer.matches === true) {
      return { rule, doubt: null };
    }
    if (answer.matches === 'unsure') {
      possible ??= { rule, doubt: answer.doubt };
    }
  }
  return possible;
}

export function ruleMatches(rule: Rule, app: LoggedApp, memberships: Memberships): Answer {
  const condition = rule.condition
    ? conditionMatches(rule.condition, app)
    : unsure('The rule uses something that this app does not recognise.');
  if (condition.matches === false) {
    return NO;
  }

  const exceptions = rule.exceptions.map((exception) => conditionMatches(exception, app));
  if (exceptions.some((answer) => answer.matches === true)) {
    return NO;
  }

  const account = accountMatches(rule.sid, app, memberships);
  if (account.matches === false) {
    return NO;
  }
  const unclear = [account, condition, ...exceptions].find((answer) => answer.matches === 'unsure');
  if (unclear) {
    return unclear;
  }
  return hasUnknownExceptions(rule) ? unsure('The rule has an exception that this app does not recognise.') : YES;
}

function hasUnknownExceptions(rule: Rule): boolean {
  const listed = Array.from(rule.element.children)
    .filter((child) => child.localName === 'Exceptions')
    .reduce((count, exceptions) => count + exceptions.children.length, 0);
  return listed > rule.exceptions.length;
}

function accountMatches(sid: string, app: LoggedApp, memberships: Memberships): Answer {
  const account = sid.toUpperCase();
  if (account === EVERYONE || account === app.user.toUpperCase()) {
    return YES;
  }
  const isMember = memberships.get(membershipKey(app.user, account));
  if (isMember === undefined) {
    return unsure(`The result depends on whether this user is in ${accountName(sid)}.`);
  }
  // Tested on Windows 11: an administrator's ordinary programs matched a rule for Administrators, but
  // their ordinary scripts did not. Other types have not been tested, so they are not assumed to match.
  if (isMember && account === ADMINISTRATORS && app.type !== 'Exe') {
    return unsure('The log does not show whether it was run as administrator.');
  }
  return isMember ? YES : NO;
}

function conditionMatches(condition: Condition, app: LoggedApp): Answer {
  switch (condition.kind) {
    case 'path':
      return pathMatches(condition, app);
    case 'publisher':
      return publisherMatches(condition, app);
    case 'hash':
      return hashMatches(condition, app);
  }
}

function hashMatches(condition: HashCondition, app: LoggedApp): Answer {
  if (app.type === 'Appx') {
    return NO;
  }
  if (!app.hash) {
    return unsure('The log does not include the hash of this file.');
  }
  if (condition.hashes.some((hash) => hash.data.replace(/^0x/i, '').toUpperCase() === app.hash)) {
    return YES;
  }
  return condition.hashes.every((hash) => hash.type.toUpperCase() === 'SHA256')
    ? NO
    : unsure('The rule uses a type of hash that the log does not always include.');
}

function publisherMatches(condition: PublisherCondition, app: LoggedApp): Answer {
  const signature = app.signature;
  if (signature === 'unsigned') {
    return NO;
  }
  if (!signature) {
    return unsure('The log does not show the publisher of this file.');
  }
  // An asterisk only means "any" on its own in these two fields:
  // https://learn.microsoft.com/en-us/windows/security/application-security/application-control/app-control-for-business/applocker/understanding-the-publisher-rule-condition-in-applocker
  const names = [
    compareNames(condition.publisher, signature.publisher),
    compareNames(condition.product, signature.product),
  ];
  if (names.includes('different')) {
    return NO;
  }

  const version = isValidVersion(signature.version) ? parseVersion(signature.version, 0) : null;
  if (version) {
    const isInRange =
      compareVersions(parseVersion(condition.lowVersion, 0), version) <= 0 &&
      compareVersions(parseVersion(condition.highVersion, Number.MAX_SAFE_INTEGER), version) >= 0;
    if (!isInRange) {
      return NO;
    }
  }

  const binary = condition.binary === '?' ? 'same' : compareNames(condition.binary, signature.binary);
  if (binary === 'different') {
    // Microsoft says part of a file name matches too, but not exactly how, so that is never treated as certain.
    return matchesWildcards(condition.binary.toLowerCase().replaceAll('?', '*'), signature.binary.toLowerCase()) ||
      signature.binary.toLowerCase().includes(condition.binary.toLowerCase())
      ? unsure('The rule names only part of the file name.')
      : NO;
  }
  if (binary === 'unclear' || names.includes('unclear')) {
    return unsure(LOST_CHARACTERS);
  }
  return version || (condition.lowVersion === '*' && condition.highVersion === '*')
    ? YES
    : unsure('The log does not show the version of this file.');
}

const LOST_CHARACTERS = 'The export of the log lost some characters in its details.';

function compareNames(wanted: string, actual: string): 'same' | 'different' | 'unclear' {
  if (wanted === '*' || wanted.toUpperCase() === actual.toUpperCase()) {
    return 'same';
  }
  const couldBe =
    actual.includes(LOST_CHARACTER) &&
    matchesWildcards(actual.toUpperCase().replaceAll(LOST_CHARACTER, '*'), wanted.toUpperCase());
  return couldBe ? 'unclear' : 'different';
}

function pathMatches(condition: PathCondition, app: LoggedApp): Answer {
  if (app.type === 'Appx') {
    return NO;
  }
  const wanted = condition.path.trim().toLowerCase();
  if (wanted === '*' || wanted === '*.*') {
    return YES;
  }
  const places = placesOf(app);
  if (places.length === 0) {
    return unsure('The log does not include the path of this file.');
  }

  const patterns = expand(withDriveVariable(wanted, systemDrive(app)));
  if ([...places, ...patterns].some((place) => UNCLEAR_NAME.test(place))) {
    return unclearNameMatches(patterns, places);
  }
  const matched = places.filter((place) => patterns.some((p) => matchesWildcards(p.replaceAll('?', '*'), place)));
  if (matched.length === 0) {
    return NO;
  }
  if (wanted.includes('?')) {
    return unsure('Microsoft does not say whether “?” works in a path.');
  }
  return matched.length === places.length
    ? YES
    : unsure('The log does not show which of two Windows folders has the file. The rule covers only one of them.');
}

/** A name shortened by Windows for old programs, such as "hello-~1.exe", or one that lost characters on export. */
const UNCLEAR_NAME = /[^\\]*(~\d|\ufffd)[^\\]*/;

/**
 * Windows sometimes logs a shortened name, which can't be turned back into the real one. Rules that use
 * one aren't enforced either, so only the folders before it can be compared. Lost characters are the same:
 * https://learn.microsoft.com/en-us/windows/security/application-security/application-control/app-control-for-business/applocker/understanding-the-path-rule-condition-in-applocker
 */
function unclearNameMatches(patterns: string[], places: string[]): Answer {
  const known = (path: string) => path.slice(0, UNCLEAR_NAME.exec(path)?.index ?? path.length);
  const answers = places.map((place) => {
    const folder = known(place);
    const isCertain = patterns.some(
      (p) => p.indexOf('*') === p.length - 1 && !UNCLEAR_NAME.test(p) && folder.startsWith(p.slice(0, -1)),
    );
    const isPossible = patterns.some((p) => {
      const start = known(p).split(/[*?]/)[0]!;
      const length = Math.min(start.length, folder.length);
      return start.slice(0, length) === folder.slice(0, length);
    });
    return isCertain ? true : isPossible ? null : false;
  });
  if (answers.every((answer) => answer === true)) {
    return YES;
  }
  return answers.every((answer) => answer === false)
    ? NO
    : unsure(
        places.some((place) => place.includes(LOST_CHARACTER))
          ? LOST_CHARACTERS
          : 'The path is shortened, as in “NAME~1”. The full path is possibly different.',
      );
}

/**
 * AppLocker uses one variable for two folders on 64-bit Windows, so a path can mean either.
 * https://learn.microsoft.com/en-us/windows/security/application-security/application-control/app-control-for-business/applocker/understanding-the-path-rule-condition-in-applocker
 */
const FOLDERS: [string, string[]][] = [
  ['%system32%\\', ['%osdrive%\\windows\\system32\\', '%osdrive%\\windows\\syswow64\\']],
  ['%windir%\\', ['%osdrive%\\windows\\']],
  ['%programfiles%\\', ['%osdrive%\\program files\\', '%osdrive%\\program files (x86)\\']],
];

function expand(path: string): string[] {
  for (const [variable, folders] of FOLDERS) {
    if (path.startsWith(variable)) {
      return folders.map((folder) => folder + path.slice(variable.length));
    }
  }
  return [path];
}

/** Everywhere the file could be. The full path, when recorded, settles which. */
function placesOf(app: LoggedApp): string[] {
  const full = app.fullPath?.toLowerCase();
  if (!app.path) {
    return full ? [withDriveVariable(full, 'c:')] : [];
  }
  const places = expand(withDriveVariable(app.path.toLowerCase(), systemDrive(app)));
  const exact = full && places.find((place) => place === withDriveVariable(full, systemDrive(app)));
  return exact ? [exact] : places;
}

/** The drive Windows is on. It is C: unless the two recorded paths show otherwise. */
function systemDrive(app: LoggedApp): string {
  const usesVariable = /^%(osdrive|windir|system32|programfiles)%/i.test(app.path ?? '');
  const drive = /^[a-z]:/i.exec(app.fullPath ?? '')?.[0];
  return usesVariable && drive ? drive.toLowerCase() : 'c:';
}

function withDriveVariable(path: string, drive: string): string {
  return path.startsWith(`${drive}\\`) ? `%osdrive%${path.slice(drive.length)}` : path;
}

/** Compares text with a pattern in which each asterisk stands for anything. Both must be in the same case. */
function matchesWildcards(pattern: string, text: string): boolean {
  const parts = pattern.split('*');
  if (parts.length === 1) {
    return pattern === text;
  }
  const start = parts[0]!;
  const end = parts.at(-1)!;
  if (text.length < start.length + end.length || !text.startsWith(start) || !text.endsWith(end)) {
    return false;
  }
  let from = start.length;
  for (const part of parts.slice(1, -1)) {
    const found = text.indexOf(part, from);
    if (found < 0) {
      return false;
    }
    from = found + part.length;
  }
  return from <= text.length - end.length;
}
