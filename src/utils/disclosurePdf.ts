import { BUSINESS_CONFIG } from '../config/business.ts';
import type { DisclosureFormRecord, DisclosureSignedFields } from '../types/studio.ts';

export interface BrandedDisclosurePdfInput {
  disclosure?: Partial<DisclosureFormRecord> | null;
  reference?: string;
  clientName?: string;
  clientEmail?: string;
  clientPhone?: string;
  dateOfBirth?: string;
  artistName?: string;
  slotDate?: string;
  slotTime?: string;
  placement?: string;
  businessRegNumber?: string;
  title?: string;
  instructions?: string;
  signatureImageDataUrl?: string | null;
  signedFields?: DisclosureSignedFields | null;
}

interface EmbeddedJpeg {
  bytes: Uint8Array;
  width: number;
  height: number;
}

const DISCLOSURE_CLAUSES = [
  '1. Age & Identification: I confirm that I am at least 18 years of age and will present valid government photo ID (SA ID, passport, or driver’s licence) prior to tattooing.',
  '2. Health & Readiness: I am not under the influence of alcohol or recreational drugs, have eaten beforehand, and have truthfully disclosed allergies, skin conditions, pregnancy/nursing, diabetes, epilepsy, blood disorders, or immune medications.',
  '3. Hygiene & Single-Use Standards: I understand RainSmiles Ink uses sealed single-use sterile needle cartridges, disposable ink caps, barrier-wrapped equipment, and regulated sharps disposal.',
  '4. Procedure Risks & Healing Variability: I acknowledge minor bleeding, swelling, redness, tenderness, or rare allergic/healing reactions are inherent to skin piercing/tattooing. Final pigment retention varies with skin type, placement, and aftercare adherence.',
  '5. Custom Art & Deposit Policy: Custom artwork is tailored to my consultation. Deposits (50% of quoted amount) are applied to the final session price and are subject to 72-hour rescheduling notice.',
  '6. Aftercare Commitment: I agree to follow RainSmiles Ink written aftercare guidance (gentle washing, clean breathable balm, avoiding soaking/sunburn/picking during dermal healing).',
  '7. POPIA Consent: I consent to RainSmiles Ink (Pty) Ltd privately storing this signed disclosure, my signature record, and reference files for studio safety and regulatory compliance.',
];

function pdfEscapeText(input: string): string {
  // Replace non-ASCII smart punctuation cleanly for WinAnsi Helvetica PDF encoding
  const normalized = input
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/\u2026/g, '...')
    .replace(/[^\x20-\x7E]/g, ' ');
  return normalized.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
}

function wrapText(text: string, maxChars: number): string[] {
  const paragraphs = String(text || '').split(/\r?\n/);
  const lines: string[] = [];
  for (const para of paragraphs) {
    const clean = para.trim();
    if (!clean) continue;
    const words = clean.split(/\s+/);
    let current = '';
    for (const word of words) {
      if (!current) {
        current = word;
      } else if (current.length + 1 + word.length <= maxChars) {
        current += ` ${word}`;
      } else {
        lines.push(current);
        current = word;
      }
    }
    if (current) lines.push(current);
  }
  return lines;
}

async function imageUrlToJpeg(
  src: string,
  targetBgHex: string,
  maxWidth: number,
  maxHeight: number
): Promise<EmbeddedJpeg | null> {
  if (typeof document === 'undefined' || typeof Image === 'undefined' || !src) {
    return null;
  }
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      if (!src.startsWith('data:')) {
        el.crossOrigin = 'anonymous';
      }
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Image load failed'));
      el.src = src;
    });
    const natW = img.naturalWidth || img.width || 120;
    const natH = img.naturalHeight || img.height || 120;
    const scale = Math.min(maxWidth / natW, maxHeight / natH, 1);
    const width = Math.max(24, Math.round(natW * scale));
    const height = Math.max(24, Math.round(natH * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.fillStyle = targetBgHex;
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(img, 0, 0, width, height);
    const jpegUrl = canvas.toDataURL('image/jpeg', 0.9);
    const base64 = jpegUrl.split(',')[1] || '';
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return { bytes, width, height };
  } catch {
    return null;
  }
}

function concatUint8Arrays(parts: Uint8Array[]): Uint8Array {
  let total = 0;
  for (const part of parts) total += part.length;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

function encodeAscii(str: string): Uint8Array {
  const bytes = new Uint8Array(str.length);
  for (let i = 0; i < str.length; i += 1) {
    bytes[i] = str.charCodeAt(i) & 0xff;
  }
  return bytes;
}

/**
 * Generates an authentic, printable A4 RainSmiles Ink (Pty) Ltd Disclosure & Consent Form PDF.
 * Preserves studio branding, logo emblem, "SMILES FORGED IN PAIN", and closing motif
 * "Even after the storm, rain can still bring smiles".
 */
export async function buildBrandedDisclosurePdfBytes(
  input: BrandedDisclosurePdfInput = {}
): Promise<Uint8Array> {
  const disc = input.disclosure || {};
  const fields: DisclosureSignedFields =
    input.signedFields || disc.signedFields || {};
  const reference = input.reference || disc.bookingReference || 'Tattoo-________';
  const clientName =
    input.clientName || disc.signatureName || '____________________________________';
  const clientEmail = input.clientEmail || disc.clientEmail || '________________________';
  const clientPhone = input.clientPhone || '________________________';
  const dateOfBirth = input.dateOfBirth || 'YYYY-MM-DD';
  const artistName = input.artistName || BUSINESS_CONFIG.artistName;
  const slotDisplay =
    input.slotDate && input.slotTime
      ? `${input.slotDate} at ${input.slotTime}`
      : 'Scheduled Appointment Date / Time';
  const placement = input.placement || '____________________________________';
  const regNo = input.businessRegNumber || 'Registered Studio (Midrand, ZA)';
  const formTitle =
    input.title || disc.title || 'Studio Tattoo Consent & Health Disclosure Form';
  const instructions =
    input.instructions ||
    disc.instructions ||
    'Please read every section carefully, complete the health & emergency details truthfully, and sign prior to your tattoo session.';

  const signatureSrc = input.signatureImageDataUrl || disc.signatureSignedUrl || null;

  const [logoJpeg, sigJpeg] = await Promise.all([
    imageUrlToJpeg('/assets/rainsmiles-flower-icon.png', '#06142B', 140, 140),
    signatureSrc ? imageUrlToJpeg(signatureSrc, '#F6EFE0', 360, 120) : Promise.resolve(null),
  ]);

  const W = 595.28; // A4 pt
  const H = 841.89; // A4 pt
  const M = 36;
  const ops: string[] = [];

  const drawText = (
    text: string,
    x: number,
    y: number,
    opts: {
      font?: 'F1' | 'F2' | 'F3';
      size?: number;
      rgb?: [number, number, number];
    } = {}
  ) => {
    const font = opts.font || 'F1';
    const size = opts.size || 9;
    const [r, g, b] = opts.rgb || [0.06, 0.09, 0.16];
    ops.push(
      `BT /${font} ${size} Tf ${r.toFixed(3)} ${g.toFixed(3)} ${b.toFixed(3)} rg 1 0 0 1 ${x.toFixed(2)} ${y.toFixed(2)} Tm (${pdfEscapeText(text)}) Tj ET`
    );
  };

  // Subtle parchment background + border
  ops.push('0.988 0.976 0.945 rg 0 0 595.28 841.89 re f');
  ops.push('0.831 0.659 0.341 RG 1.2 w 22 22 551.28 797.89 re S');
  ops.push('0.024 0.078 0.169 RG 0.5 w 26 26 543.28 789.89 re S');

  // Top Midnight Navy Header Banner
  const headerBottom = H - 122;
  ops.push(`0.024 0.078 0.169 rg 26 ${headerBottom.toFixed(2)} 543.28 96 re f`);
  ops.push(
    `0.831 0.659 0.341 RG 1.4 w 26 ${headerBottom.toFixed(2)} m 569.28 ${headerBottom.toFixed(2)} l S`
  );

  // Flower Logo in Header (Image XObject or Crisp Vector Sunburst Fallback)
  if (logoJpeg) {
    ops.push(`q 58 0 0 58 40 ${(H - 103).toFixed(2)} cm /ImLogo Do Q`);
  } else {
    ops.push(`0.831 0.659 0.341 RG 1.5 w 68 ${(H - 74).toFixed(2)} 18 0 360 arc S`);
    ops.push(`0.831 0.659 0.341 rg 68 ${(H - 74).toFixed(2)} 7 0 360 arc f`);
  }

  // Header Brand & Taglines
  drawText(BUSINESS_CONFIG.legalName.toUpperCase(), 110, H - 52, {
    font: 'F2',
    size: 13.5,
    rgb: [0.933, 0.816, 0.518],
  });
  drawText(BUSINESS_CONFIG.primaryTagline, 110, H - 66, {
    font: 'F3',
    size: 7.5,
    rgb: [0.831, 0.659, 0.341],
  });
  drawText(formTitle, 110, H - 83, {
    font: 'F2',
    size: 10.5,
    rgb: [0.965, 0.937, 0.878],
  });
  drawText(`${BUSINESS_CONFIG.address.full}  |  ${BUSINESS_CONFIG.contact.email}`, 110, H - 98, {
    font: 'F1',
    size: 7.2,
    rgb: [0.78, 0.722, 0.592],
  });
  drawText(`Ref: ${reference}`, W - M - 120, H - 54, {
    font: 'F3',
    size: 9.5,
    rgb: [0.933, 0.816, 0.518],
  });
  drawText(`Reg: ${regNo}`, W - M - 120, H - 68, {
    font: 'F1',
    size: 7,
    rgb: [0.78, 0.722, 0.592],
  });

  let y = headerBottom - 18;

  // Section 1: Booking & Client Details Box
  ops.push(`0.955 0.935 0.885 rg ${M} ${(y - 68).toFixed(2)} ${(W - M * 2).toFixed(2)} 68 re f`);
  ops.push(`0.831 0.659 0.341 RG 0.75 w ${M} ${(y - 68).toFixed(2)} ${(W - M * 2).toFixed(2)} 68 re S`);
  drawText('1. CLIENT & APPOINTMENT DETAILS', M + 8, y - 13, {
    font: 'F2',
    size: 8.5,
    rgb: [0.024, 0.078, 0.169],
  });
  drawText(`Client Full Name: ${clientName}`, M + 8, y - 28, { font: 'F1', size: 8.2 });
  drawText(`Booking Ref: ${reference}`, 340, y - 28, { font: 'F3', size: 8.2 });
  drawText(`Email: ${clientEmail}`, M + 8, y - 42, { font: 'F1', size: 8.2 });
  drawText(`Phone: ${clientPhone}`, 340, y - 42, { font: 'F1', size: 8.2 });
  drawText(`Date of Birth (18+): ${dateOfBirth}`, M + 8, y - 56, { font: 'F1', size: 8.2 });
  drawText(`Session: ${slotDisplay} (${artistName})`, 240, y - 56, { font: 'F1', size: 8.2 });

  y -= 80;

  // Section 2: Structured Health, Identity & Emergency Fields
  ops.push(`0.972 0.958 0.922 rg ${M} ${(y - 78).toFixed(2)} ${(W - M * 2).toFixed(2)} 78 re f`);
  ops.push(`0.831 0.659 0.341 RG 0.75 w ${M} ${(y - 78).toFixed(2)} ${(W - M * 2).toFixed(2)} 78 re S`);
  drawText('2. HEALTH, EMERGENCY & IDENTITY DISCLOSURE FIELDS', M + 8, y - 13, {
    font: 'F2',
    size: 8.5,
    rgb: [0.024, 0.078, 0.169],
  });
  drawText(
    `SA ID / Passport No: ${fields.idOrPassport?.trim() || '_____________________________'}`,
    M + 8,
    y - 28,
    { font: 'F1', size: 8.2 }
  );
  drawText(`Placement: ${placement}`, 310, y - 28, { font: 'F1', size: 8.2 });
  drawText(
    `Emergency Contact: ${fields.emergencyContactName?.trim() || '_______________________'}`,
    M + 8,
    y - 43,
    { font: 'F1', size: 8.2 }
  );
  drawText(
    `Emergency Phone: ${fields.emergencyContactPhone?.trim() || '_____________________'}`,
    310,
    y - 43,
    { font: 'F1', size: 8.2 }
  );
  drawText(
    `Allergies / Medical Notes: ${fields.allergiesOrConditions?.trim() || 'None declared / ___________________________________________'}`,
    M + 8,
    y - 58,
    { font: 'F1', size: 8 }
  );
  drawText(
    `${fields.fitAndSoberConfirmed ? '[X]' : '[ ]'} 18+ Sober & Fit to Be Tattooed     ${fields.aftercareUnderstood ? '[X]' : '[ ]'} Aftercare & POPIA Terms Read & Understood`,
    M + 8,
    y - 71,
    { font: 'F2', size: 7.6, rgb: [0.024, 0.078, 0.169] }
  );

  y -= 92;

  // Section 3: Studio Instructions
  drawText('3. STUDIO INSTRUCTIONS & SPECIFIC NOTES', M, y, {
    font: 'F2',
    size: 8.5,
    rgb: [0.024, 0.078, 0.169],
  });
  y -= 13;
  const instrLines = wrapText(instructions, 96).slice(0, 4);
  for (const line of instrLines) {
    drawText(line, M + 4, y, { font: 'F1', size: 8, rgb: [0.22, 0.25, 0.32] });
    y -= 10.5;
  }

  y -= 6;

  // Section 4: Core Studio Disclosure & Informed Consent Terms
  drawText('4. INFORMED CONSENT, SAFETY & LEGAL DISCLOSURES', M, y, {
    font: 'F2',
    size: 8.5,
    rgb: [0.024, 0.078, 0.169],
  });
  y -= 13;
  for (const clause of DISCLOSURE_CLAUSES) {
    const wrapped = wrapText(clause, 100);
    for (const line of wrapped) {
      drawText(line, M + 4, y, { font: 'F1', size: 7.7, rgb: [0.16, 0.19, 0.25] });
      y -= 9.8;
    }
    y -= 2.5;
  }

  y -= 6;

  // Section 5: Signature & Verification Block
  const sigBoxHeight = 112;
  const sigBoxBottom = Math.max(60, y - sigBoxHeight);
  ops.push(`0.965 0.945 0.898 rg ${M} ${sigBoxBottom.toFixed(2)} ${(W - M * 2).toFixed(2)} ${sigBoxHeight} re f`);
  ops.push(`0.024 0.078 0.169 RG 1 w ${M} ${sigBoxBottom.toFixed(2)} ${(W - M * 2).toFixed(2)} ${sigBoxHeight} re S`);

  drawText('5. CLIENT DECLARATION & SIGNATURE', M + 10, sigBoxBottom + sigBoxHeight - 15, {
    font: 'F2',
    size: 8.8,
    rgb: [0.024, 0.078, 0.169],
  });

  const isSigned = disc.status === 'acknowledged';
  const methodLabel =
    disc.completionMethod === 'digital'
      ? 'COMPLETED DIGITALLY ON RAINSMILES INK PORTAL'
      : disc.completionMethod === 'printed_upload'
        ? 'COMPLETED VIA SIGNED COPY UPLOAD'
        : 'PENDING SIGNATURE (Sign digitally online OR print, sign & upload/bring to studio)';

  drawText(`Status: ${methodLabel}`, M + 10, sigBoxBottom + sigBoxHeight - 28, {
    font: 'F3',
    size: 7.5,
    rgb: isSigned ? [0.05, 0.45, 0.28] : [0.55, 0.36, 0.08],
  });

  if (sigJpeg) {
    ops.push(
      `q 190 0 0 56 ${(M + 10).toFixed(2)} ${(sigBoxBottom + 24).toFixed(2)} cm /ImSig Do Q`
    );
    ops.push(
      `0.024 0.078 0.169 RG 0.6 w ${(M + 10).toFixed(2)} ${(sigBoxBottom + 22).toFixed(2)} m ${(M + 205).toFixed(2)} ${(sigBoxBottom + 22).toFixed(2)} l S`
    );
    drawText('Electronic Signature Captured', M + 10, sigBoxBottom + 11, {
      font: 'F1',
      size: 7,
      rgb: [0.3, 0.34, 0.4],
    });
  } else {
    ops.push(
      `0.024 0.078 0.169 RG 0.75 w ${(M + 10).toFixed(2)} ${(sigBoxBottom + 32).toFixed(2)} m ${(M + 235).toFixed(2)} ${(sigBoxBottom + 32).toFixed(2)} l S`
    );
    drawText('Client Handwritten Signature', M + 10, sigBoxBottom + 20, {
      font: 'F1',
      size: 7.2,
      rgb: [0.3, 0.34, 0.4],
    });
  }

  const rightX = M + 255;
  drawText(
    `Printed Legal Name: ${disc.signatureName || (clientName.includes('_') ? '____________________________' : clientName)}`,
    rightX,
    sigBoxBottom + 62,
    { font: 'F1', size: 8 }
  );
  drawText(
    `Date Signed: ${disc.acknowledgedAt ? new Date(disc.acknowledgedAt).toLocaleString() : '____ / ____ / 20____'}`,
    rightX,
    sigBoxBottom + 47,
    { font: 'F1', size: 8 }
  );
  if (disc.signedIp) {
    drawText(`Verification Audit IP: ${disc.signedIp}`, rightX, sigBoxBottom + 33, {
      font: 'F3',
      size: 7.2,
      rgb: [0.3, 0.34, 0.4],
    });
  } else {
    drawText('Witness / Studio Verification: ________________________', rightX, sigBoxBottom + 33, {
      font: 'F1',
      size: 7.5,
    });
  }
  drawText('18+ Attestation Confirmed: [X] / [ ]', rightX, sigBoxBottom + 18, {
    font: 'F1',
    size: 7.5,
  });

  // Closing Motif Footer
  drawText(`"${BUSINESS_CONFIG.closingMotif}"`, M, 34, {
    font: 'F2',
    size: 8.2,
    rgb: [0.024, 0.078, 0.169],
  });
  drawText(`${BUSINESS_CONFIG.brandName} · ${BUSINESS_CONFIG.domain}`, W - M - 160, 34, {
    font: 'F3',
    size: 7.5,
    rgb: [0.45, 0.36, 0.16],
  });

  const streamContent = ops.join('\n');
  const streamBytes = encodeAscii(streamContent);

  // Build PDF Object Table
  const objects: Array<{ id: number; body: Uint8Array }> = [];
  // 1: Catalog, 2: Pages, 3: Page, 4: Fonts F1/F2/F3, 5/6/7: Fonts, 8: Content stream, optional 9: ImLogo, optional 10: ImSig
  const xObjectEntries: string[] = [];
  let nextObjId = 9;
  let logoObjId: number | null = null;
  let sigObjId: number | null = null;
  if (logoJpeg) {
    logoObjId = nextObjId++;
    xObjectEntries.push(`/ImLogo ${logoObjId} 0 R`);
  }
  if (sigJpeg) {
    sigObjId = nextObjId++;
    xObjectEntries.push(`/ImSig ${sigObjId} 0 R`);
  }

  objects.push({
    id: 1,
    body: encodeAscii('<< /Type /Catalog /Pages 2 0 R >>'),
  });
  objects.push({
    id: 2,
    body: encodeAscii('<< /Type /Pages /Kids [3 0 R] /Count 1 >>'),
  });
  objects.push({
    id: 3,
    body: encodeAscii(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595.28 841.89] /Resources << /Font << /F1 5 0 R /F2 6 0 R /F3 7 0 R >>${
        xObjectEntries.length > 0 ? ` /XObject << ${xObjectEntries.join(' ')} >>` : ''
      } >> /Contents 8 0 R >>`
    ),
  });
  objects.push({
    id: 4,
    body: encodeAscii('<< /Producer (RainSmiles Ink Consent PDF Engine) >>'),
  });
  objects.push({
    id: 5,
    body: encodeAscii('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>'),
  });
  objects.push({
    id: 6,
    body: encodeAscii('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>'),
  });
  objects.push({
    id: 7,
    body: encodeAscii('<< /Type /Font /Subtype /Type1 /BaseFont /Courier /Encoding /WinAnsiEncoding >>'),
  });
  objects.push({
    id: 8,
    body: concatUint8Arrays([
      encodeAscii(`<< /Length ${streamBytes.length} >>\nstream\n`),
      streamBytes,
      encodeAscii('\nendstream'),
    ]),
  });

  if (logoJpeg && logoObjId !== null) {
    objects.push({
      id: logoObjId,
      body: concatUint8Arrays([
        encodeAscii(
          `<< /Type /XObject /Subtype /Image /Width ${logoJpeg.width} /Height ${logoJpeg.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${logoJpeg.bytes.length} >>\nstream\n`
        ),
        logoJpeg.bytes,
        encodeAscii('\nendstream'),
      ]),
    });
  }

  if (sigJpeg && sigObjId !== null) {
    objects.push({
      id: sigObjId,
      body: concatUint8Arrays([
        encodeAscii(
          `<< /Type /XObject /Subtype /Image /Width ${sigJpeg.width} /Height ${sigJpeg.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${sigJpeg.bytes.length} >>\nstream\n`
        ),
        sigJpeg.bytes,
        encodeAscii('\nendstream'),
      ]),
    });
  }

  objects.sort((a, b) => a.id - b.id);
  const chunks: Uint8Array[] = [encodeAscii('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n')];
  const offsets: number[] = [0];
  let cursor = chunks[0]!.length;

  for (const obj of objects) {
    offsets.push(cursor);
    const header = encodeAscii(`${obj.id} 0 obj\n`);
    const footer = encodeAscii('\nendobj\n');
    chunks.push(header, obj.body, footer);
    cursor += header.length + obj.body.length + footer.length;
  }

  const xrefStart = cursor;
  const xrefLines = [`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`];
  for (let i = 1; i < offsets.length; i += 1) {
    xrefLines.push(`${String(offsets[i]).padStart(10, '0')} 00000 n \n`);
  }
  xrefLines.push(
    `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Info 4 0 R >>\nstartxref\n${xrefStart}\n%%EOF`
  );
  chunks.push(encodeAscii(xrefLines.join('')));

  return concatUint8Arrays(chunks);
}

export async function buildBrandedDisclosurePdfFileName(
  reference?: string,
  signed = false
): Promise<string> {
  const cleanRef = (reference || 'Studio-Template').replace(/[^a-zA-Z0-9_-]/g, '');
  return `RainSmiles-Ink-Disclosure-${cleanRef}${signed ? '-Signed' : ''}.pdf`;
}

export async function downloadBrandedDisclosurePdf(
  input: BrandedDisclosurePdfInput = {}
): Promise<void> {
  const pdfBytes = await buildBrandedDisclosurePdfBytes(input);
  const copy = new Uint8Array(pdfBytes.byteLength);
  copy.set(pdfBytes);
  const blob = new Blob([copy.buffer], { type: 'application/pdf' });
  const blobUrl = URL.createObjectURL(blob);
  const fileName = await buildBrandedDisclosurePdfFileName(
    input.reference || input.disclosure?.bookingReference,
    input.disclosure?.status === 'acknowledged'
  );
  const anchor = document.createElement('a');
  anchor.href = blobUrl;
  anchor.download = fileName;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(blobUrl), 4000);
}

export async function printBrandedDisclosurePdf(
  input: BrandedDisclosurePdfInput = {}
): Promise<void> {
  const pdfBytes = await buildBrandedDisclosurePdfBytes(input);
  const copy = new Uint8Array(pdfBytes.byteLength);
  copy.set(pdfBytes);
  const blob = new Blob([copy.buffer], { type: 'application/pdf' });
  const blobUrl = URL.createObjectURL(blob);

  const iframe = document.createElement('iframe');
  iframe.setAttribute('aria-hidden', 'true');
  iframe.className = 'fixed -left-[9999px] top-0 w-0 h-0 border-0 opacity-0 pointer-events-none';
  iframe.src = blobUrl;

  const cleanup = () => {
    window.setTimeout(() => {
      iframe.remove();
      URL.revokeObjectURL(blobUrl);
    }, 60_000);
  };

  let printed = false;
  iframe.onload = () => {
    if (printed) return;
    printed = true;
    try {
      iframe.contentWindow?.focus();
      iframe.contentWindow?.print();
      cleanup();
    } catch {
      iframe.remove();
      URL.revokeObjectURL(blobUrl);
      void downloadBrandedDisclosurePdf(input);
    }
  };

  iframe.onerror = () => {
    iframe.remove();
    URL.revokeObjectURL(blobUrl);
    void downloadBrandedDisclosurePdf(input);
  };

  document.body.appendChild(iframe);
}

