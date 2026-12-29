# How to review a change

You do not need to read all of the code. Read the part that can cause harm. Use tests and free tools for the rest.

## For each pull request

1. **Read the description.** It says what changes, what could go wrong and which lines to read. If it is not clear, do not merge it. If one pull request has two purposes, ask for two pull requests.
2. **Look at the file list.** Use the table below to see which files to read.
3. **Look at the changed tests.** Test names are plain English. Ask: is this the behavior I want? Be careful if a test was removed or made weaker.
4. **Look at the checks.** They must be green. Open **Review help** to see the test strength.
5. **Get a second review.** In a new Claude Code session, run `/code-review` and the pull request number. A new session does not know the reasons of the session that wrote the code, so it is less likely to repeat its mistakes.
6. **Try it.** Do the task in the app. Open the saved XML and compare it with what the screen said.

## Which files to read

| Files | If they are wrong | What to do |
| --- | --- | --- |
| `src/policy/newRule.ts`, `conditions.ts` | A rule allows or blocks the wrong files | Read each changed line |
| `src/policy/defaults.ts`, `review.ts`, `coverage.ts`, `paths.ts` | The app saves a policy that locks people out, or does not warn about a risk | Read each changed line |
| `src/policy/policy.ts`, `editor.ts` | The saved file is not the same as the policy on the screen | Read each changed line |
| `src/apps/` | A rule has the wrong hash or publisher | Read the tests. Compare one file with `Get-AppLockerFileInformation` on Windows |
| `src/policy/evtx.ts`, `events.ts`, `replay.ts` | The event log check gives a wrong answer | Read the tests |
| `src/ui/` | Usually, you can see the problem | Try it in the app |
| `package.json`, `.github/` | Code from other people runs in the build | Ask why each new item is necessary |

## Start with these functions

These functions make the most important decisions. Read them one time, and later changes are easier to understand.

| Function | What it decides | Tests |
| --- | --- | --- |
| `conditionFor` in `newRule.ts` | What a new rule matches. It must never match more than the user chose. | "never covers more than was asked for when a file lacks a detail", C9 |
| `missingDefaults` in `defaults.ts` | Which of Microsoft's default rules are missing. | E1 |
| `findLockoutRisks` in `review.ts` | If the app refuses to save. | E1, E11 |
| `isUserWritable` in `paths.ts` | If the app warns that users can put files in a folder. | C3 |
| `toXml` in `policy.ts` | What goes into the saved file. | B3, B6 |

To get help with one, ask Claude: "Explain `conditionFor` line by line. Give an example of an input and its result for each branch. Then tell me which branches have no test."

## Test strength

A green test shows only that the test passed. It does not show that the test can find a mistake. The **Test strength** check makes small mistakes in the rule code, one at a time, and runs the unit tests for each one. The score is the percentage of mistakes that the tests found.

- Look for a score that goes down, not for 100%. Some of the mistakes have no effect.
- The browser tests are not included, so the score is lower than the true value.
- Download `test-strength.html` from the check to see each mistake that the tests did not find.

## What it costs

| Tool | Cost |
| --- | --- |
| [CodeQL](https://docs.github.com/en/code-security/concepts/code-scanning/about-code-scanning) | Free for public repositories |
| [GitHub Actions](https://docs.github.com/en/billing/concepts/product-billing/github-actions) | Free for public repositories, on standard runners |
| [Stryker](https://stryker-mutator.io/), for test strength | Free and open source |
| [`/code-review`](https://code.claude.com/docs/en/code-review-local) | Uses the limits of your Claude plan |

If the repository becomes private, CodeQL needs a paid license and GitHub Actions has a monthly limit.

## What this does not find

- A test that expects the wrong behavior. Only a person can decide what is correct.
- A mistake that the code, its tests and the second review all share.
- A difference between this app and Windows. For that, use the Windows tests in the [test plan](TEST-PLAN.md).
