const SOURCE = 'sample/station_day_tasks_2k.csv';
const MESSAGE = `请上传甲方站点日能耗 ZIP，包内根目录需包含 manifest.json 和 ${SOURCE}。`;

/** @param {Blob} file @returns {Promise<void>} */
export async function validateEnergyArchive(file) {
  // 只读取 ZIP 尾部和文件目录，避免将整份能耗数据包加载进浏览器内存。
  const tailStart = Math.max(0, file.size - 65557);
  const tail = new DataView(await file.slice(tailStart).arrayBuffer());
  let end = -1;
  for (let offset = tail.byteLength - 22; offset >= 0; offset--) {
    if (tail.getUint32(offset, true) === 0x06054b50
      && offset + 22 + tail.getUint16(offset + 20, true) === tail.byteLength) {
      end = offset;
      break;
    }
  }
  if (end < 0 || tail.getUint16(end + 4, true) || tail.getUint16(end + 6, true)) throw new Error(MESSAGE);
  const count = tail.getUint16(end + 10, true);
  const size = tail.getUint32(end + 12, true);
  const start = tail.getUint32(end + 16, true);
  if (count === 65535 || size > 8 * 1024 * 1024 || start + size > tailStart + end) throw new Error(MESSAGE);
  const directory = new DataView(await file.slice(start, start + size).arrayBuffer());
  const names = new Set();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let offset = 0;
  for (let index = 0; index < count; index++) {
    if (offset + 46 > directory.byteLength || directory.getUint32(offset, true) !== 0x02014b50) throw new Error(MESSAGE);
    const length = directory.getUint16(offset + 28, true);
    const next = offset + 46 + length + directory.getUint16(offset + 30, true) + directory.getUint16(offset + 32, true);
    if (next > directory.byteLength) throw new Error(MESSAGE);
    names.add(decoder.decode(new Uint8Array(directory.buffer, offset + 46, length)));
    offset = next;
  }
  if (!names.has('manifest.json') || !names.has(SOURCE)) throw new Error(MESSAGE);
}
