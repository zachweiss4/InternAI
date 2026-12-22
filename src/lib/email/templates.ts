// @:user-owned - your email templates. Edit, add, or delete freely.
// Each template returns { subject, html, text }; send it via the framework transport:
//   import { sendEmail } from '@/lib/email/send';
//   import { jobAlertEmail } from '@/lib/email/templates';
//   await sendEmail({ to: user.email, ...jobAlertEmail({ ... }) });
// renderEmail() is a plain inline-styled shell - email clients drop <style>/<link>, so style inline.
// renderEmail() auto-escapes its heading/body/cta/footer, so pass RAW values (don't escapeHtml() them
// first - that double-escapes). escapeHtml() is only for when you hand-build an html string yourself.

import { formatSalary, type SalaryPeriod } from '@/lib/search/salary';

/** Subject + rendered bodies - spread into sendEmail({ to, ... }). */
export interface EmailContent {
  subject: string;
  html: string;
  text?: string;
}

export interface RenderEmailOptions {
  heading: string;
  /** Body paragraphs (plain text; escaped for you). */
  body: string[];
  /** Optional call-to-action button. */
  cta?: { label: string; url: string };
  /** Optional footer line under the divider. */
  footer?: string;
}

/** Escape a value for safe interpolation into an HTML attribute or text node. */
export function escapeHtml(value: unknown): string {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Wrap content in a minimal, inline-styled email shell. Restyle to match the brand. */
export function renderEmail(options: RenderEmailOptions): { html: string; text: string } {
  const paragraphs = options.body
    .map(
      (line) =>
        `<p style="margin:0 0 16px;color:#333333;font-size:15px;line-height:1.6;">${escapeHtml(line)}</p>`,
    )
    .join('');
  const button = options.cta
    ? `<p style="margin:24px 0 0;"><a href="${escapeHtml(options.cta.url)}" style="display:inline-block;padding:10px 20px;background:#111111;color:#ffffff;text-decoration:none;font-size:15px;">${escapeHtml(options.cta.label)}</a></p>`
    : '';
  const footer = options.footer
    ? `<div style="margin-top:24px;padding-top:16px;border-top:1px solid #e5e5e5;color:#999999;font-size:12px;">${escapeHtml(options.footer)}</div>`
    : '';
  const html = [
    '<div style="max-width:560px;margin:0 auto;padding:24px;font-family:Arial,Helvetica,sans-serif;">',
    `<h1 style="margin:0 0 16px;color:#111111;font-size:22px;">${escapeHtml(options.heading)}</h1>`,
    paragraphs,
    button,
    footer,
    '</div>',
  ].join('');
  const text = [
    options.heading,
    '',
    ...options.body,
    ...(options.cta ? ['', `${options.cta.label}: ${options.cta.url}`] : []),
    ...(options.footer ? ['', options.footer] : []),
  ].join('\n');
  return { html, text };
}

/** Job alert notification email - lists matching internships. */
export function jobAlertEmail(input: {
  name: string;
  field: string | null;
  fieldNames?: string[];
  companyNames?: string[];
  location: string | null;
  locations?: string[];
  season?: string | null;
  jobs: Array<{
    title: string;
    company: string;
    location: string;
    applyUrl: string;
    salaryMin?: number;
    salaryMax?: number;
    salaryPeriod?: SalaryPeriod;
  }>;
  /** New matches that did not fit in this email. */
  moreJobs?: number;
  searchUrl: string;
}): EmailContent {
  const {
    name,
    field,
    fieldNames = [],
    companyNames = [],
    location,
    locations = [],
    season,
    jobs,
    moreJobs = 0,
    searchUrl,
  } = input;
  const moreLine =
    moreJobs > 0
      ? `${moreJobs} more new ${moreJobs === 1 ? 'match is' : 'matches are'} waiting. Your next alert email will include more of them, or you can search now.`
      : null;
  const fields = fieldNames.length > 0 ? fieldNames : field ? [field] : [];
  const fieldLabel = fields.length > 0 ? fields.join(', ') : 'any field';
  const companyLabel = companyNames.length > 0 ? companyNames.join(', ') : 'any company';
  const locationList = locations.length > 0 ? locations : location ? [location] : [];
  const locationLabel = locationList.length > 0 ? locationList.join(', ') : 'any location';
  const seasonLabel = season === 'summer' ? 'Summer' : season === 'fall' ? 'Fall' : 'any season';
  const subject = `New internships matching your alert: ${fieldLabel} in ${locationLabel}`;

  const jobItems = jobs
    .map((j) => {
      const pay = formatSalary(j.salaryMin, j.salaryMax, j.salaryPeriod);
      const salary = pay ? ` · ${escapeHtml(pay)}` : '';
      return `<li style="margin-bottom:14px;"><a href="${escapeHtml(j.applyUrl)}" style="color:#111111;font-weight:600;text-decoration:underline;">${escapeHtml(j.title)}</a><br><span style="color:#555555;font-size:14px;">${escapeHtml(j.company)} · ${escapeHtml(j.location)}${salary}</span></li>`;
    })
    .join('');

  const html = [
    '<div style="max-width:560px;margin:0 auto;padding:24px;font-family:Arial,Helvetica,sans-serif;">',
    '<h1 style="margin:0 0 16px;color:#111111;font-size:22px;">New internships for you</h1>',
    `<p style="margin:0 0 16px;color:#333333;font-size:15px;line-height:1.6;">Hi ${escapeHtml(name)}, here are new ${escapeHtml(seasonLabel)} internships from <strong>${escapeHtml(companyLabel)}</strong> or matching <strong>${escapeHtml(fieldLabel)}</strong> in <strong>${escapeHtml(locationLabel)}</strong>:</p>`,
    `<ul style="padding-left:20px;color:#333333;font-size:15px;line-height:1.6;">${jobItems}</ul>`,
    ...(moreLine
      ? [
          `<p style="margin:0 0 16px;color:#333333;font-size:15px;line-height:1.6;">${escapeHtml(moreLine)}</p>`,
        ]
      : []),
    `<p style="margin:24px 0 0;"><a href="${escapeHtml(searchUrl)}" style="display:inline-block;padding:10px 20px;background:#111111;color:#ffffff;text-decoration:none;font-size:15px;">Search more internships →</a></p>`,
    '<div style="margin-top:24px;padding-top:16px;border-top:1px solid #e5e5e5;color:#999999;font-size:12px;">You received this because you have a job alert set up on InternAI.</div>',
    '</div>',
  ].join('');

  const { text } = renderEmail({
    heading: `New internships: ${fieldLabel} in ${locationLabel}`,
    body: [
      `Hi ${name},`,
      `Here are new ${seasonLabel} internships from ${companyLabel} or matching ${fieldLabel} in ${locationLabel}:`,
      ...jobs.map((j) => {
        const pay = formatSalary(j.salaryMin, j.salaryMax, j.salaryPeriod);
        return `- ${j.title} at ${j.company} (${j.location})${pay ? ` · ${pay}` : ''}: ${j.applyUrl}`;
      }),
      ...(moreLine ? [moreLine] : []),
    ],
    cta: { label: 'Search more internships →', url: searchUrl },
    footer: 'You received this because you have a job alert set up on InternAI.',
  });

  return { subject, html, text };
}

/** "Did you hear back?" email covering every application that has been quiet for a week. */
export function applicationReminderEmail(input: {
  name: string;
  applications: Array<{ jobTitle: string; company: string }>;
  applicationsUrl: string;
}): EmailContent {
  const { name, applications, applicationsUrl } = input;
  const only = applications.length === 1 ? applications[0] : undefined;
  const subject = only
    ? `Did you hear back from ${only.company}?`
    : `Did you hear back from these ${applications.length} applications?`;
  const { html, text } = renderEmail({
    heading: subject,
    body: [
      `Hi ${name},`,
      only
        ? `It's been over a week since you applied to ${only.jobTitle} at ${only.company}. Did you hear back?`
        : "It's been over a week since you applied to these internships. Did you hear back from any of them?",
      ...(only
        ? []
        : applications.map((application) => `${application.company}: ${application.jobTitle}`)),
    ],
    cta: { label: 'Update application status', url: applicationsUrl },
    footer:
      'You received this because you track applications on InternAI. We ask once for each one.',
  });
  return { subject, html, text };
}

export function passwordResetEmail(input: {
  name: string;
  resetUrl: string;
  minutes: number;
}): EmailContent {
  const { html, text } = renderEmail({
    heading: 'Reset your InternAI password',
    body: [
      `Hi ${input.name},`,
      `Use the button below to choose a new password. The link works once and expires in ${input.minutes} minutes.`,
      'If you did not ask for this, you can ignore this email. Your password stays the same.',
    ],
    cta: { label: 'Choose a new password', url: input.resetUrl },
  });
  return { subject: 'Reset your InternAI password', html, text };
}
