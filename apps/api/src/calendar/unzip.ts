/** The calendars inside a zip, which is how Google hands out an export. Nothing is written to disk. */
import { inflateRawSync } from 'node:zlib';
import { FeedFormatError } from './ics';

const END = 0x06054b50;
const ENTRY = 0x02014b50;
/** The end record is 22 bytes, plus a comment of up to 65,535. */
const END_BYTES = 22;
const MAX_COMMENT = 0xffff;

export const isZip = (file: Buffer): boolean => file.length > 4 && file.readUInt32LE(0) === 0x04034b50;

export interface ZippedCalendar {
  name: string;
  text: string;
}

/** Every `.ics` file in the zip; `maxBytes` is for all of them unpacked, so a small zip cannot fill the memory. */
export function calendarsInZip(zip: Buffer, maxBytes: number): ZippedCalendar[] {
  try {
    let end = zip.length - END_BYTES;
    while (end >= 0 && zip.readUInt32LE(end) !== END) end = zip.length - end > END_BYTES + MAX_COMMENT ? -1 : end - 1;
    if (end < 0) throw new RangeError('no end record');

    const found: ZippedCalendar[] = [];
    let left = maxBytes;
    let at = zip.readUInt32LE(end + 16);
    for (let n = zip.readUInt16LE(end + 10); n > 0; n--) {
      if (zip.readUInt32LE(at) !== ENTRY) throw new RangeError('no entry');
      const [flags, method, packed] = [zip.readUInt16LE(at + 8), zip.readUInt16LE(at + 10), zip.readUInt32LE(at + 20)];
      const [nameBytes, extraBytes, commentBytes] = [zip.readUInt16LE(at + 28), zip.readUInt16LE(at + 30), zip.readUInt16LE(at + 32)];
      const header = zip.readUInt32LE(at + 42);
      const name = zip.toString('utf8', at + 46, at + 46 + nameBytes);
      at += 46 + nameBytes + extraBytes + commentBytes;
      if (!/\.ics$/i.test(name) || name.startsWith('__MACOSX/')) continue;
      if (flags & 1) throw new FeedFormatError('That zip file has a password. Export the calendar again and choose the new file.');
      const start = header + 30 + zip.readUInt16LE(header + 26) + zip.readUInt16LE(header + 28);
      const data = zip.subarray(start, start + packed);
      if (data.length !== packed || (method !== 0 && method !== 8)) throw new RangeError('no data');
      if (left <= 0 || (method === 0 && packed > left)) throw tooLarge(maxBytes);
      const text = method === 0 ? data : inflateRawSync(data, { maxOutputLength: left });
      left -= text.length;
      found.push({ name: name.split('/').at(-1)!, text: text.toString('utf8') });
    }
    return found;
  } catch (error) {
    if (error instanceof FeedFormatError) throw error;
    if ((error as { code?: string }).code === 'ERR_BUFFER_TOO_LARGE') throw tooLarge(maxBytes);
    throw new FeedFormatError('That zip file is damaged or incomplete. Export the calendar again and choose the new file.');
  }
}

const tooLarge = (maxBytes: number) => new FeedFormatError(`The calendar is larger than ${Math.round(maxBytes / 1024 / 1024)} MB`);
