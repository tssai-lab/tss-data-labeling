import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { zipSync, strToU8 } from 'fflate';
import { validateEnergyArchive } from './energyImportArchive.mjs';

const source = 'sample/station_day_tasks_2k.csv';

test('能耗包预检接受约定的 manifest 和站点日 CSV', async () => {
  await validateEnergyArchive(new Blob([zipSync({ 'manifest.json': strToU8('{}'), [source]: strToU8('task_id,h00\nA,1\n') })]));
});

test('全量未标注小时表和日表可以放在根目录或外层数据集目录，样例表可省略', async () => {
  for (const root of ['', 'dataset/']) {
    await validateEnergyArchive(new Blob([zipSync({
      [`${root}manifest.json`]: strToU8('{}'),
      [`${root}data/hourly.csv`]: strToU8('station_key,value_kwh\nST-1,1\n'),
      [`${root}data/daily.csv`]: strToU8('station_key,value_kwh\nST-1,24\n'),
    })]));
  }
  await validateEnergyArchive(new Blob([zipSync({
    'dataset/manifest.json': strToU8('{}'), [`dataset/${source}`]: strToU8('task_id\nA\n'),
  })]));
});

test('缺少清单、缺少数据表和目录错放分别显示实际原因', async () => {
  for (const files of [
    { 'tasks.json': strToU8('[]') }, { 'readings.csv': strToU8('t,value\n0,1\n') },
    { [source]: strToU8('task_id\nA\n') },
  ]) await assert.rejects(validateEnergyArchive(new Blob([zipSync(files)])), /缺少数据清单 manifest.json/);
  await assert.rejects(validateEnergyArchive(new Blob([zipSync({ 'manifest.json': strToU8('{}') })])), /未找到站点日能耗数据表/);
  await assert.rejects(validateEnergyArchive(new Blob([zipSync({
    'dataset/manifest.json': strToU8('{}'), [source]: strToU8('task_id\nA\n'),
  })])), /不在同一数据集目录/);
});

test('小时表存在时必须配套日表，不能用样例表绕过全量输入校验', async () => {
  await assert.rejects(validateEnergyArchive(new Blob([zipSync({
    'manifest.json': strToU8('{}'), 'data/hourly.csv': strToU8('value_kwh\n1\n'),
    [source]: strToU8('task_id\nA\n'),
  })])), /缺少日表 data\/daily.csv/);
  await assert.rejects(validateEnergyArchive(new Blob([zipSync({
    'manifest.json': strToU8('{}'), 'data/daily.csv': strToU8('value_kwh\n24\n'),
  })])), /缺少小时表 data\/hourly.csv/);
});

test('数据表放在错误目录时指出实际路径与期望路径', async () => {
  await assert.rejects(validateEnergyArchive(new Blob([zipSync({
    'dataset/manifest.json': strToU8('{}'),
    'dataset/data/daily.csv': strToU8('value_kwh\n24\n'),
    'data/hourly.csv': strToU8('value_kwh\n1\n'),
  })])), /小时表目录不匹配：应为 dataset\/data\/hourly.csv，当前为 data\/hourly.csv/);
});

test('空ZIP、损坏ZIP和分卷ZIP不会被误报为缺少能耗数据表', async () => {
  await assert.rejects(validateEnergyArchive(new Blob([zipSync({})])), /ZIP 中没有文件/);
  await assert.rejects(validateEnergyArchive(new Blob([new Uint8Array(10)])), /不完整或已损坏/);
  const bytes = zipSync({ 'manifest.json': strToU8('{}'), [source]: strToU8('task_id\nA\n') });
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  view.setUint16(bytes.length - 22 + 4, 1, true);
  await assert.rejects(validateEnergyArchive(new Blob([bytes])), /不支持分卷 ZIP/);
});

test('多个能耗数据集不能混在一个ZIP中导入', async () => {
  await assert.rejects(validateEnergyArchive(new Blob([zipSync({
    'one/manifest.json': strToU8('{}'), [`one/${source}`]: strToU8('task_id\nA\n'),
    'two/manifest.json': strToU8('{}'), [`two/${source}`]: strToU8('task_id\nB\n'),
  })])), /只能包含一份/);
});

test('能耗包预检只读取尾部和目录，不整包加载明细数据', async () => {
  const blob = new Blob([zipSync({ 'manifest.json': strToU8('{}'), [source]: strToU8('task_id\nA\n'),
    'data/hourly.csv': new Uint8Array(2 * 1024 * 1024), 'data/daily.csv': strToU8('value_kwh\n1\n') }, { level: 0 })]);
  const reads = [];
  await validateEnergyArchive({ size: blob.size, slice(start, end = blob.size) {
    reads.push(end - start); return blob.slice(start, end);
  } });
  assert.ok(Math.max(...reads) <= 65557);
  assert.ok(reads.reduce((sum, size) => sum + size, 0) < blob.size);
});

test('实际交付的全量原始数据ZIP通过预检', { skip: !process.env.ENERGY_ARCHIVE_PATH }, async () => {
  const bytes = await readFile(process.env.ENERGY_ARCHIVE_PATH);
  await validateEnergyArchive(new Blob([bytes]));
});
