const SOURCE = 'sample/station_day_tasks_2k.csv';
const INVALID_ZIP = '站点日能耗 ZIP 不完整或已损坏，请重新压缩后上传。';

/** @param {Set<string>} names @param {string} root @param {string} file @param {string} label */
function requireDataFile(names, root, file, label) {
  const expected = `${root}${file}`;
  if (names.has(expected)) return;
  const misplaced = [...names].find((name) => name === file || name.endsWith(`/${file}`));
  if (misplaced)
    throw new Error(`${label}目录不匹配：应为 ${expected}，当前为 ${misplaced}。请调整目录后重新打包。`);
  throw new Error(`缺少${label} ${expected}。全量站点日能耗导入需要同时提供小时表和日表。`);
}

/** @param {Blob} file @returns {Promise<void>} */
export async function validateEnergyArchive(file) {
  if (file.size < 22) throw new Error(INVALID_ZIP);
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
  if (end < 0) throw new Error(INVALID_ZIP);
  if (tail.getUint16(end + 4, true) || tail.getUint16(end + 6, true)
      || tail.getUint16(end + 8, true) !== tail.getUint16(end + 10, true))
    throw new Error('不支持分卷 ZIP，请将站点日能耗数据打包为单个 ZIP 后上传。');
  const count = tail.getUint16(end + 10, true);
  const size = tail.getUint32(end + 12, true);
  const start = tail.getUint32(end + 16, true);
  if (count === 65535 || size === 0xffffffff || start === 0xffffffff)
    throw new Error('当前不支持 ZIP64，请使用普通 ZIP 格式重新打包站点日能耗数据。');
  if (size > 8 * 1024 * 1024)
    throw new Error('ZIP 文件目录超过 8 MiB，请减少无关文件或分批上传站点日能耗数据。');
  if (start + size > tailStart + end) throw new Error(INVALID_ZIP);
  if (!count) throw new Error('ZIP 中没有文件，请加入未标注的站点日能耗数据后重新上传。');
  const directory = new DataView(await file.slice(start, start + size).arrayBuffer());
  const names = new Set();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let offset = 0;
  for (let index = 0; index < count; index++) {
    if (offset + 46 > directory.byteLength || directory.getUint32(offset, true) !== 0x02014b50) throw new Error(INVALID_ZIP);
    const length = directory.getUint16(offset + 28, true);
    const next = offset + 46 + length + directory.getUint16(offset + 30, true) + directory.getUint16(offset + 32, true);
    if (next > directory.byteLength) throw new Error(INVALID_ZIP);
    let name;
    try { name = decoder.decode(new Uint8Array(directory.buffer, offset + 46, length)); }
    catch { throw new Error('ZIP 文件名编码无法识别，请使用 UTF-8 文件名重新压缩站点日能耗数据。'); }
    if (names.has(name)) throw new Error('ZIP 内存在重复文件路径，请重新整理未标注数据。');
    names.add(name);
    offset = next;
  }
  const manifests = [...names]
    .filter((name) => name === 'manifest.json' || name.endsWith('/manifest.json'))
    .map((name) => name.slice(0, -'manifest.json'.length));
  if (!manifests.length)
    throw new Error('缺少数据清单 manifest.json，请将清单与站点日能耗数据放在同一数据集目录后重新打包。');
  const dataFiles = ['data/hourly.csv', 'data/daily.csv', SOURCE];
  const roots = manifests.filter((root) => dataFiles.some((name) => names.has(`${root}${name}`)));
  if (roots.length > 1) throw new Error('一个 ZIP 只能包含一份站点日能耗数据集，请分别上传。');
  if (!roots.length) {
    if ([...names].some((name) => dataFiles.some((file) => name === file || name.endsWith(`/${file}`))))
      throw new Error('manifest.json 与站点日能耗数据表不在同一数据集目录，请保持清单与 data/ 或 sample/ 的相对路径。');
    throw new Error(`未找到站点日能耗数据表，请提供 data/hourly.csv 和 data/daily.csv，或 ${SOURCE}。`);
  }
  const root = roots[0];
  if (names.has(`${root}data/hourly.csv`) || names.has(`${root}data/daily.csv`)) {
    requireDataFile(names, root, 'data/hourly.csv', '小时表');
    requireDataFile(names, root, 'data/daily.csv', '日表');
  }
}
