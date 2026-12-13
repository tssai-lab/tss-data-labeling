import assert from 'node:assert/strict';
import test from 'node:test';
import { zipSync, strToU8 } from 'fflate';
import { validateEnergyArchive } from './energyImportArchive.mjs';

const source = 'sample/station_day_tasks_2k.csv';

test('能耗包预检接受约定的 manifest 和站点日 CSV', async () => {
  await validateEnergyArchive(new Blob([zipSync({ 'manifest.json': strToU8('{}'), [source]: strToU8('task_id,h00\nA,1\n') })]));
});

test('通用 JSON、普通 CSV、缺失文件和多包一层目录均明确提示能耗包要求', async () => {
  for (const files of [
    { 'tasks.json': strToU8('[]') }, { 'readings.csv': strToU8('t,value\n0,1\n') },
    { [source]: strToU8('task_id\nA\n') },
    { 'dataset/manifest.json': strToU8('{}'), [`dataset/${source}`]: strToU8('task_id\nA\n') },
  ]) await assert.rejects(validateEnergyArchive(new Blob([zipSync(files)])), /站点日能耗 ZIP/);
});

test('能耗包预检只读取尾部和目录，不整包加载明细数据', async () => {
  const blob = new Blob([zipSync({ 'manifest.json': strToU8('{}'), [source]: strToU8('task_id\nA\n'),
    'data/hourly.csv': new Uint8Array(2 * 1024 * 1024) }, { level: 0 })]);
  const reads = [];
  await validateEnergyArchive({ size: blob.size, slice(start, end = blob.size) {
    reads.push(end - start); return blob.slice(start, end);
  } });
  assert.ok(Math.max(...reads) <= 65557);
  assert.ok(reads.reduce((sum, size) => sum + size, 0) < blob.size);
});
