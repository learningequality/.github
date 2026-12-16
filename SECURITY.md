# Security Policy

This policy applies to all repositories under [@learningequality](https://github.com/learningequality).

## Reporting

Use the **Report a vulnerability** button on the affected repository's Security tab to open a private report. If that's not available, email `security@learningequality.org`. Please don't open a public issue, PR, or forum post for security reports.

## Scope

In scope: source code in Learning Equality-maintained repositories, and official builds and packages we publish.

Out of scope: third-party deployments of our software, third-party plugins or forks, dependency vulnerabilities (report those upstream), and findings that require physical access or an already-authenticated admin doing what admins are documented to do.

**Do not test against Learning Equality-operated services** (e.g. anything under a `learningequality.org` subdomain). Reproduce locally — our projects are straightforward to install and run, and we'll help if you get stuck.

## What to include

- The affected component (repository, file, endpoint, version) and how to reproduce.
- A working proof of concept for **each claimed impact**. If you assert exfiltration, RCE, or privilege escalation, demonstrate it — don't just demonstrate the precondition. Hypothesised follow-on impact is fine, but label it as such.
- The deployment context you tested against. Many impact claims depend on environment — cloud metadata exfiltration only matters for cloud-hosted instances, for example.
- **AI usage (required).** State explicitly whether you used AI, and if so, how: finding the issue, writing the proof of concept, or drafting the report. Run the proof of concept yourself and check every claim against the code before submitting. See [Using AI](https://learningequality.org/contributing-to-our-open-code-base/#using-generative-ai).

<!--
AI usage is REQUIRED in every report.

State whether you used AI. If you did, explain how you used it.

If you used AI, the report must follow our [Using AI](https://learningequality.org/contributing-to-our-open-code-base/#using-generative-ai) guidance and our DEEP framework. DEEP asks you to:

  Disclose - Be open about when you've used AI, whether to find the vulnerability, write the proof of concept, or draft the report.
  Engage critically - Question what is generated. Run the proof of concept yourself and check every claim against the code.
  Edit - Cut the report down before you submit it. Most reporters skip this step, and most reports we receive are far too long. Our own advisories usually describe a vulnerability in under 150 words.
    * Say each thing once. Don't repeat the summary in the details and again in the impact.
    * Give the shortest proof of concept that shows the impact, with only the output that proves it.
    * Remove any impact you haven't demonstrated, or label it as hypothesised.
    * Keep a suggested fix to one or two sentences.
    * Leave out severity justifications, lists of similar CVEs, comparisons with past advisories, and accounts of how you searched or what you are not claiming.
  Process sharing - Explain how you used the AI, so we know what you verified yourself.

Examples of good disclosures:

  "I used Claude Code to find this and draft the report. The draft was 1,100 words and explained the same missing check in three sections. I cut it to one paragraph and the two requests that reproduce it, then ran both requests myself against a local install of the newest pre-release."

  "I found this by hand while syncing two devices, and used Gemini to write the proof of concept. I replaced its 150-line script with three curl commands. I also deleted its severity table, its list of similar CVEs, and an impact I couldn't reproduce."

-->

Reports will be triaged at the level of impact actually shown. Reports that don't show how the issue could be exploited will be closed and not credited. We'll ask for a missing AI usage statement before triaging.

## Already-fixed vulnerabilities

Before reporting, check that the vulnerability still exists in our publicly available code, including pre-releases and the newest `release-v*` branch. Reports of vulnerabilities already fixed there will be closed and not credited, even if the latest stable release is still affected. They don't help us secure our code.

## Response

We'll acknowledge within 5 business days and give an initial assessment within 14. Learning Equality is a small team; response times may slip during holidays or release freezes.

## Disclosure

Coordinated disclosure. We develop a fix privately, ship it, and publish a GitHub Security Advisory at release. Target window is 90 days from confirmation, faster for severe issues. Please hold public write-ups until the advisory is out — we're happy to link to them from the advisory once it is.

## Credit and bounties

No paid bounty — Learning Equality is a non-profit. Reporters are credited in the advisory and release notes unless they ask not to be, the vulnerability was already fixed in publicly available code, or the report doesn't show how it could be exploited.

## Safe harbour

We won't pursue legal action against good-faith research that follows this policy.
