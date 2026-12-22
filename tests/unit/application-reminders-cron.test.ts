// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

interface Row {
  id: string;
  userId: string;
  jobTitle: string;
  company: string;
  status: string;
  updatedAt: Date;
  reminderSentAt: Date | null;
}

const db = vi.hoisted(() => ({ rows: [] as Row[] }));
const sendEmailMock = vi.hoisted(() => vi.fn());

vi.mock('@/lib/email/send', () => ({ sendEmail: sendEmailMock }));
vi.mock('@/lib/db', () => ({
  prisma: {
    jobApplication: {
      findMany: async ({
        where,
      }: {
        where: { status: string; updatedAt: { lt: Date }; reminderSentAt?: null };
      }) =>
        db.rows.filter(
          (row) =>
            row.status === where.status &&
            row.updatedAt < where.updatedAt.lt &&
            (!('reminderSentAt' in where) || row.reminderSentAt === null),
        ),
      updateMany: async ({
        where,
        data,
      }: {
        where: { id: { in: string[] } };
        data: { reminderSentAt: Date };
      }) => {
        for (const row of db.rows) {
          if (where.id.in.includes(row.id)) row.reminderSentAt = data.reminderSentAt;
        }
        return { count: where.id.in.length };
      },
    },
    user: {
      findMany: async () => [
        { id: 'user-1', email: 'one@example.test', name: 'One' },
        { id: 'user-2', email: 'two@example.test', name: 'Two' },
      ],
    },
  },
}));

import { GET } from '@/app/api/cron/application-reminders/route';

const DAY = 24 * 60 * 60 * 1000;
const run = () => GET(new Request('http://localhost/api/cron/application-reminders'));

function row(id: string, userId: string, overrides: Partial<Row> = {}): Row {
  return {
    id,
    userId,
    jobTitle: `Role ${id}`,
    company: `Company ${id}`,
    status: 'Applied',
    updatedAt: new Date(Date.now() - 10 * DAY),
    reminderSentAt: null,
    ...overrides,
  };
}

beforeEach(() => {
  db.rows = [];
  sendEmailMock.mockReset();
  sendEmailMock.mockResolvedValue({ id: 'email-1' });
  delete process.env.CRON_SECRET;
});

describe('application reminder cron', () => {
  it('sends each person one email that lists every application, and only once', async () => {
    db.rows = [row('a', 'user-1'), row('b', 'user-1'), row('c', 'user-2')];

    expect(await (await run()).json()).toMatchObject({ sent: 2, failed: 0 });
    expect(sendEmailMock.mock.calls.map(([email]) => email.to)).toEqual([
      'one@example.test',
      'two@example.test',
    ]);
    const first = sendEmailMock.mock.calls[0]?.[0];
    for (const body of [first.html, first.text]) {
      expect(body).toContain('Company a');
      expect(body).toContain('Company b');
      expect(body).not.toContain('Company c');
    }

    expect(await (await run()).json()).toMatchObject({ sent: 0 });
    expect(sendEmailMock).toHaveBeenCalledTimes(2);
  });

  it('tries again the next day when an email could not be sent', async () => {
    db.rows = [row('a', 'user-1')];
    sendEmailMock.mockRejectedValueOnce(new Error('resend send failed: 500'));
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    expect(await (await run()).json()).toMatchObject({ sent: 0, failed: 1 });
    // Logs identify the account by id, not by email address.
    expect(JSON.stringify(logged.mock.calls)).not.toContain('one@example.test');
    logged.mockRestore();

    expect(await (await run()).json()).toMatchObject({ sent: 1, failed: 0 });
  });

  it('leaves recent applications and other statuses alone', async () => {
    db.rows = [
      row('recent', 'user-1', { updatedAt: new Date(Date.now() - 3 * DAY) }),
      row('interview', 'user-1', { status: 'Interviewing' }),
    ];
    expect(await (await run()).json()).toMatchObject({ sent: 0 });
    expect(sendEmailMock).not.toHaveBeenCalled();
  });

  it('lists at most 15 in one email and keeps the rest for the next one', async () => {
    db.rows = Array.from({ length: 18 }, (_, n) => row(`n${n}`, 'user-1'));
    await run();
    expect(db.rows.filter((item) => item.reminderSentAt)).toHaveLength(15);
    await run();
    expect(db.rows.filter((item) => item.reminderSentAt)).toHaveLength(18);
  });

  it('escapes company and role names', async () => {
    db.rows = [row('a', 'user-1', { company: '<b>Acme</b>' })];
    await run();
    expect(sendEmailMock.mock.calls[0]?.[0].html).not.toContain('<b>Acme</b>');
  });
});
