import path from 'node:path';
import mammoth from 'mammoth';
import { extractText, getDocumentProxy } from 'unpdf';
import { normalizeWhitespace } from './util.js';

export async function extractResumeText(buffer: Buffer, originalName: string, mime: string): Promise<string> {
  const ext = path.extname(originalName).toLowerCase();
  let text = '';
  if (ext === '.pdf' || mime === 'application/pdf') {
    const pdf = await getDocumentProxy(new Uint8Array(buffer));
    const result = await extractText(pdf, { mergePages: true });
    text = Array.isArray(result.text) ? result.text.join('\n') : String(result.text ?? '');
  } else if (ext === '.docx' || mime.includes('wordprocessingml')) {
    const result = await mammoth.extractRawText({ buffer });
    text = result.value;
  } else if (ext === '.txt' || ext === '.md' || mime.startsWith('text/')) {
    text = buffer.toString('utf8');
  } else if (ext === '.doc') {
    throw new Error('Legacy .doc files are not supported. Save your resume as PDF or DOCX and upload again.');
  } else {
    throw new Error('Unsupported file type. Upload a PDF, DOCX or TXT resume.');
  }
  const cleaned = text
    .replace(/\r/g, '')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  if (cleaned.length < 40) {
    throw new Error('Could not read enough text from this file. If it is a scanned PDF, upload a text-based PDF or DOCX.');
  }
  return cleaned;
}

export function inferContact(text: string): { email: string; phone: string } {
  const email = text.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i)?.[0] ?? '';
  const phoneMatch = text.match(/(?:\+?\d{1,3}[\s.-]?)?(?:\(?\d{2,4}\)?[\s.-]?){2,4}\d{3,4}/);
  const phone = phoneMatch ? normalizeWhitespace(phoneMatch[0]) : '';
  return { email, phone: phone.length >= 8 ? phone : '' };
}

/**
 * Best-effort total years of work experience from a resume.
 * First looks for an explicit statement ("3+ years of experience"), then falls back to the span of dated roles.
 */
export function inferYearsExperience(text: string): string {
  const t = text.replace(/\s+/g, ' ');
  const explicit = [
    /(\d{1,2}(?:\.\d)?)\s*\+?\s*(?:years?|yrs?)\s+(?:of\s+)?(?:total\s+|professional\s+|industry\s+|relevant\s+|hands[- ]on\s+|work\s+|working\s+|full[- ]time\s+)?experience/i,
    /(?:experience|experienced)\s*(?:of|:|-)\s*(\d{1,2}(?:\.\d)?)\s*\+?\s*(?:years?|yrs?)/i,
    /(\d{1,2}(?:\.\d)?)\s*\+?\s*(?:years?|yrs?)\s+(?:in|as|working|building|developing|with)\b/i,
  ];
  for (const re of explicit) {
    const m = t.match(re);
    if (m) {
      const n = Number.parseFloat(m[1]);
      if (Number.isFinite(n) && n >= 0 && n <= 50) return String(n);
    }
  }
  // Dated roles, e.g. "2021 - 2023", "Jan 2020 – Present", "2022 to now".
  const month = '(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\\.?\\s+';
  const re = new RegExp(
    `(?:(?:${month})|\\b)((?:19|20)\\d{2})\\s*(?:-|–|—|to)\\s*(?:(?:${month})|\\b)((?:19|20)\\d{2}|present|current|now|ongoing)`,
    'gi',
  );
  const nowYear = new Date().getFullYear();
  let earliest = Infinity;
  let latest = -Infinity;
  for (const m of t.matchAll(re)) {
    const start = Number.parseInt(m[1], 10);
    const endToken = m[2].toLowerCase();
    const end = /^(present|current|now|ongoing)$/.test(endToken) ? nowYear : Number.parseInt(endToken, 10);
    if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) continue;
    earliest = Math.min(earliest, start);
    latest = Math.max(latest, end);
  }
  if (Number.isFinite(earliest) && Number.isFinite(latest)) {
    const total = latest - earliest;
    if (total >= 1 && total <= 45) return String(total);
  }
  return '';
}
