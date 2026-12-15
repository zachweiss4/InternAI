// @vitest-environment node
import { readFile } from 'node:fs/promises';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/lib/require-auth', () => ({ requireAuth: async () => ({ id: 'user-1' }) }));

const pdfParse = vi.hoisted(() => vi.fn());
vi.mock('pdf-parse', () => ({ default: pdfParse }));

import { POST } from '@/app/api/upload/route';

function uploadRequest(name: string, type: string): Request {
  const body = new FormData();
  body.append('file', new File(['%PDF-1.4 test'], name, { type }));
  return new Request('http://localhost/api/upload', { method: 'POST', body });
}

describe('POST /api/upload', () => {
  beforeEach(() => {
    pdfParse.mockReset();
    // A storage token in the environment must not change what the route does.
    process.env.BLOB_READ_WRITE_TOKEN = 'test-token-not-a-real-credential';
  });

  it('returns extracted text and no stored URL', async () => {
    pdfParse.mockResolvedValue({ text: 'Jane Doe resume' });
    const res = await POST(uploadRequest('resume.pdf', 'application/pdf'));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      url: null,
      text: 'Jane Doe resume',
      filename: 'resume.pdf',
    });
  });

  it('reports a parser failure instead of returning empty text', async () => {
    pdfParse.mockRejectedValue(new Error('bad xref'));
    const res = await POST(uploadRequest('resume.pdf', 'application/pdf'));
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: 'Could not extract resume text' });
  });

  it('rejects a file with no readable text instead of reporting success', async () => {
    pdfParse.mockResolvedValue({ text: '\n\n\n\n' });
    const res = await POST(uploadRequest('scan.pdf', 'application/pdf'));
    expect(res.status).toBe(422);
    expect(await res.json()).toEqual({
      error: 'No readable text found. Upload a text-based PDF or DOCX.',
    });
  });

  it('never imports the blob client', async () => {
    const source = await readFile('src/app/api/upload/route.ts', 'utf8');
    expect(source).not.toContain('@vercel/blob');
  });
});
