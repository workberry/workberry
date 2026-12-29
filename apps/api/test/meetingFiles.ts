/** Made-up calendar files for the tests and the demo. */
import { deflateRawSync } from 'node:zlib';

export const calendarFile = (name: string | null, ...events: string[]) => ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Test//EN', ...(name ? [`X-WR-CALNAME:${name}`] : []), ...events, 'END:VCALENDAR'].join('\r\n');

export const calendarEvent = (uid: string, title: string, ...lines: string[]) => ['BEGIN:VEVENT', `UID:${uid}`, ...(lines.some((l) => l.startsWith('DTSTAMP')) ? [] : ['DTSTAMP:20261224T050000Z']), `SUMMARY:${title}`, ...lines, 'END:VEVENT'].join('\r\n');

/** `20261223T100000` and minutes, in a zone. */
export function at(start: string, minutes: number, zone = 'Asia/Kolkata'): string[] {
  const from = new Date(`${start.slice(0, 4)}-${start.slice(4, 6)}-${start.slice(6, 8)}T${start.slice(9, 11)}:${start.slice(11, 13)}:00Z`);
  const end = new Date(from.getTime() + minutes * 60_000).toISOString().replace(/[-:]|\.\d{3}Z/g, '');
  return [`DTSTART;TZID=${zone}:${start}`, `DTEND;TZID=${zone}:${end}`];
}

export const guests = (address: string, answer: string) => ['ORGANIZER;CN=Boss:mailto:boss@example.test', 'ATTENDEE;PARTSTAT=ACCEPTED;CN=Boss:mailto:boss@example.test', `ATTENDEE;PARTSTAT=${answer};CN=Me:mailto:${address}`];

/** A zip the way Google writes one: sizes only in the directory at the end. */
export function zip(files: Record<string, string>): Buffer {
  const local: Buffer[] = [];
  const directory: Buffer[] = [];
  let offset = 0;
  for (const [name, text] of Object.entries(files)) {
    const [title, data] = [Buffer.from(name), deflateRawSync(Buffer.from(text))];
    const head = Buffer.alloc(30);
    head.writeUInt32LE(0x04034b50, 0);
    head.writeUInt16LE(8, 6);
    head.writeUInt16LE(8, 8);
    head.writeUInt16LE(title.length, 26);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt16LE(8, 10);
    entry.writeUInt32LE(data.length, 20);
    entry.writeUInt32LE(Buffer.byteLength(text), 24);
    entry.writeUInt16LE(title.length, 28);
    entry.writeUInt32LE(offset, 42);
    local.push(head, title, data);
    directory.push(entry, title);
    offset += 30 + title.length + data.length;
  }
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...local, ...directory, end]);
}
