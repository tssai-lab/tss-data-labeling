"""Trusted codecs for table rows and document nodes. Never executes input code."""
import csv
import datetime
import decimal
import io
import json
import math
from pathlib import Path

MAX_RECORDS = 10000
MAX_NODES = 20000
MAX_BYTES = 64 * 1024 * 1024
MAX_XLSX_COLUMNS = 1000
MAX_XLSX_SCANNED_ROWS = 100000
MAX_XLSX_SCANNED_CELLS = 10000000


def dumps(value):
    return json.dumps(value, ensure_ascii=False, allow_nan=False, separators=(',', ':'))


def load_json(text):
    def unique(pairs):
        obj = {}
        for key, value in pairs:
            if key in obj:
                raise ValueError('重复字段: ' + key)
            obj[key] = value
        return obj
    return json.loads(text, object_pairs_hook=unique,
                      parse_constant=lambda value: (_ for _ in ()).throw(ValueError('非有限数值')))


def normalize(value, depth=0, seen=None):
    if depth > 64:
        raise ValueError('数据嵌套超过 64 层')
    seen = seen if seen is not None else [0]
    seen[0] += 1
    if seen[0] > MAX_NODES:
        raise ValueError('单条记录节点过多')
    if isinstance(value, str) and len(value) > 1048576:
        raise ValueError('单个文本值过长')
    if value is None or isinstance(value, (str, bool, int)):
        return value
    if isinstance(value, float):
        if not math.isfinite(value):
            raise ValueError('非有限数值')
        return value
    if isinstance(value, (datetime.date, datetime.datetime, datetime.time, decimal.Decimal)):
        return str(value)
    if isinstance(value, dict):
        if any(not isinstance(key, str) for key in value):
            raise ValueError('字段名必须是字符串')
        return {key: normalize(item, depth + 1, seen) for key, item in value.items()}
    if isinstance(value, (list, tuple)):
        return [normalize(item, depth + 1, seen) for item in value]
    raise ValueError('不支持的数据值类型: ' + type(value).__name__)


def headers(values):
    if not values or any(not isinstance(v, str) or not v.strip() for v in values) or len(set(values)) != len(values):
        raise ValueError('表头不能为空或重复')
    if len(values) > 1000:
        raise ValueError('表格最多 1000 列')
    return values


def _xlsx_blank(value):
    return value is None or isinstance(value, str) and not value.strip()


def _xlsx_error(message, *, sheet=None, row=None, column=None, code='INVALID_RECORD'):
    result = {'code': code}
    location = []
    if sheet is not None:
        result['sheet'] = sheet
        location.append('工作表「' + sheet + '」')
    if row is not None:
        result['row'] = row
        location.append('第 ' + str(row) + ' 行')
    if column is not None:
        from openpyxl.utils import get_column_letter
        result['column'] = get_column_letter(column)
        location.append(result['column'] + ' 列')
    result['error'] = ('，'.join(location) + '：' if location else '') + message
    return result


class _XlsxLimitExceeded(ValueError):
    """Resource limits reject the file; they must not be swallowed as sheet errors."""


def _parse_xlsx(path):
    import zipfile
    from openpyxl import load_workbook
    from openpyxl.utils.exceptions import InvalidFileException
    from xml.etree.ElementTree import ParseError

    with path.open('rb') as source:
        signature = source.read(4)
    if signature not in (b'PK\x03\x04', b'PK\x05\x06', b'PK\x07\x08'):
        yield _xlsx_error('文件不是有效的 XLSX 工作簿；请另存为未加密的 .xlsx，不能只修改扩展名', code='FILE_FORMAT_MISMATCH')
        return
    try:
        # Bound the nested ZIP before openpyxl reads worksheet XML.
        with zipfile.ZipFile(path) as archive:
            if len(archive.infolist()) > 10000 or sum(e.file_size for e in archive.infolist()) > MAX_BYTES:
                raise _XlsxLimitExceeded('XLSX 展开大小超过限制')
            if 'xl/workbook.xml' not in archive.namelist():
                yield _xlsx_error('ZIP 内容不是 XLSX 工作簿，请上传真实的 .xlsx 文件', code='FILE_FORMAT_MISMATCH')
                return
    except zipfile.BadZipFile:
        yield _xlsx_error('XLSX 文件已损坏或不完整，请重新另存并上传', code='INVALID_XLSX')
        return
    invalid_workbook = (InvalidFileException, zipfile.BadZipFile, ParseError, KeyError, TypeError, ValueError, IndexError)
    try:
        book = load_workbook(io.BytesIO(path.read_bytes()), read_only=True, data_only=False, keep_links=False)
    except invalid_workbook:
        yield _xlsx_error('无法读取 XLSX 工作簿，请重新另存为未加密的 .xlsx 文件', code='INVALID_XLSX')
        return

    scanned_rows = scanned_cells = 0

    def rows(sheet):
        nonlocal scanned_rows, scanned_cells
        # Some producers write stale or enormous dimensions. Scan actual XML rows.
        sheet.reset_dimensions()
        for cells in sheet.iter_rows():
            scanned_rows += 1
            scanned_cells += len(cells)
            if scanned_rows > MAX_XLSX_SCANNED_ROWS or scanned_cells > MAX_XLSX_SCANNED_CELLS:
                raise _XlsxLimitExceeded('工作表「' + sheet.title + '」超过 XLSX 扫描上限，请清理多余空行、列或格式')
            cells = list(cells)
            # Ignore formatting-only cells, but preserve text, 0 and false.
            while cells and cells[-1].value is None:
                cells.pop()
            if len(cells) > MAX_XLSX_COLUMNS:
                raise _XlsxLimitExceeded('工作表「' + sheet.title + '」超过 1000 列扫描上限')
            yield cells

    def parse_sheet(sheet, iterator):
        first = next(iterator, ())
        names = [cell.value for cell in first]
        while names and _xlsx_blank(names[-1]):
            names.pop()
        if not names:
            for line, cells in enumerate(iterator, 2):
                if any(not _xlsx_blank(cell.value) for cell in cells):
                    yield _xlsx_error('第一行没有表头，但第 ' + str(line) + ' 行存在数据；请在第一行填写文本列名',
                                      sheet=sheet.title, row=1, column=1, code='INVALID_RECORD_HEADER')
                    break
            return  # Entirely blank or formatting-only sheet.
        seen = set()
        for column, (name, cell) in enumerate(zip(names, first), 1):
            message = None
            if cell.data_type in {'f', 'e'}:
                message = '表头不能包含公式或 Excel 错误值，请填写静态文本列名'
            elif _xlsx_blank(name):
                message = '表头为空，请填写文本列名'
            elif not isinstance(name, str):
                message = '表头必须是文本，不能使用数字、日期或布尔值作为列名'
            elif name in seen:
                message = '表头重复，请为每一列设置唯一名称'
            if message:
                yield _xlsx_error(message, sheet=sheet.title, row=1, column=column, code='INVALID_RECORD_HEADER')
                return
            seen.add(name)
        for line, cells in enumerate(iterator, 2):
            values = [cell.value for cell in cells]
            if all(_xlsx_blank(value) for value in values):
                continue
            extra = next((i for i, value in enumerate(values[len(names):], len(names) + 1) if not _xlsx_blank(value)), None)
            if extra is not None:
                yield _xlsx_error('该列存在数据，但第一行缺少表头；请补齐文本列名',
                                  sheet=sheet.title, row=line, column=extra, code='INVALID_RECORD_HEADER')
                continue
            invalid = next(((i, cell.data_type) for i, cell in enumerate(cells[:len(names)], 1) if cell.data_type in {'f', 'e'}), None)
            if invalid is not None:
                column, kind = invalid
                message = '含公式，请先转换为静态值' if kind == 'f' else '单元格包含 Excel 错误值，请修正后上传'
                yield _xlsx_error(message, sheet=sheet.title, row=line, column=column)
                continue
            values.extend([None] * max(0, len(names) - len(values)))
            try:
                record = normalize(dict(zip(names, values[:len(names)])))
            except ValueError as error:
                yield _xlsx_error(str(error), sheet=sheet.title, row=line)
                continue
            yield {'record': record, 'row': line, 'sheet': sheet.title}

    found_record = found_error = False
    try:
        for sheet in book:
            iterator = rows(sheet)
            try:
                for item in parse_sheet(sheet, iterator):
                    found_record |= 'record' in item
                    found_error |= 'error' in item
                    yield item
            except _XlsxLimitExceeded:
                raise
            except invalid_workbook:
                found_error = True
                yield _xlsx_error('工作表单元格数据损坏或无法读取，请重新另存为 XLSX', sheet=sheet.title, code='INVALID_XLSX')
            finally:
                iterator.close()
        if not found_record and not found_error:
            yield _xlsx_error('工作簿中没有可导入的数据记录；空白、仅格式或只有表头的工作表不会生成样本', code='EMPTY_RECORD_FILE')
    finally:
        book.close()


def parse_file(path, name, structured):
    suffix = Path(name).suffix.lower()
    if structured and suffix == '.csv':
        with path.open(encoding='utf-8-sig', newline='') as source:
            try:
                dialect = csv.Sniffer().sniff(source.read(8192), delimiters=',;\t')
            except csv.Error:
                dialect = csv.excel
            source.seek(0)
            reader = csv.reader(source, dialect, strict=True)
            names = headers(next(reader, []))
            for index, values in enumerate(reader, 2):
                if len(values) != len(names):
                    yield {'error': '列数与表头不一致', 'row': index}
                else:
                    yield {'record': dict(zip(names, values)), 'row': index}
    elif structured and suffix == '.xlsx':
        yield from _parse_xlsx(path)
    elif structured and suffix == '.parquet':
        import pyarrow.parquet as pq
        parquet = pq.ParquetFile(path)
        headers(parquet.schema_arrow.names)
        if sum(parquet.metadata.row_group(i).total_byte_size for i in range(parquet.metadata.num_row_groups)) > MAX_BYTES:
            raise ValueError('Parquet 展开大小超过限制')
        if parquet.metadata.num_rows > MAX_RECORDS:
            raise ValueError('单次最多 10000 条记录')
        index = 0
        for batch in parquet.iter_batches(batch_size=100):
            for row in batch.to_pylist():
                index += 1
                yield {'record': normalize(row), 'row': index}
    elif not structured and suffix in {'.json', '.jsonl'}:
        text = path.read_text(encoding='utf-8-sig')
        if suffix == '.jsonl':
            for index, line in enumerate(text.splitlines(), 1):
                if not line.strip():
                    continue
                try:
                    yield {'record': normalize(load_json(line)), 'row': index, 'raw': line}
                except (ValueError, RecursionError) as error:
                    yield {'error': str(error), 'row': index}
        else:
            value = load_json(text)
            for index, record in enumerate(value if isinstance(value, list) else [value], 1):
                yield {'record': normalize(record), 'row': index, 'raw': dumps(record) if isinstance(value, list) else text}
    elif not structured and suffix in {'.yaml', '.yml'}:
        import yaml
        class UniqueSafeLoader(yaml.SafeLoader):
            def construct_mapping(self, node, deep=False):
                keys = [self.construct_object(key, deep=deep) for key, _ in node.value]
                if any(not isinstance(key, str) for key in keys) or len(keys) != len(set(keys)):
                    raise ValueError('YAML 字段名必须是唯一字符串')
                return super().construct_mapping(node, deep=deep)
        text = path.read_text(encoding='utf-8-sig')
        # Disallow aliases to avoid cycles and expansion bombs.
        if any(isinstance(token, (yaml.tokens.AliasToken, yaml.tokens.AnchorToken)) for token in yaml.scan(text)):
            raise ValueError('YAML 不允许锚点或别名')
        docs = list(yaml.load_all(text, Loader=UniqueSafeLoader))
        for index, value in enumerate(docs, 1):
            yield {'record': normalize(value), 'row': index, 'raw': text if len(docs) == 1 else yaml.safe_dump(value, allow_unicode=True)}
    elif not structured and suffix == '.xml':
        from defusedxml import ElementTree as ET
        text = path.read_text(encoding='utf-8-sig')
        def node(element, depth=0):
            if depth > 64:
                raise ValueError('XML 嵌套过深')
            value = {'tag': element.tag, 'attributes': dict(element.attrib), 'text': element.text or '', 'tail': element.tail or ''}
            value['children'] = [node(child, depth + 1) for child in element]
            return value
        root = ET.fromstring(text, forbid_dtd=True, forbid_entities=True, forbid_external=True)
        yield {'record': normalize(node(root)), 'row': 1, 'raw': text}
    else:
        raise ValueError('当前插件不支持此文件格式')


def pointer(value, path):
    if not isinstance(path, str) or (path and not path.startswith('/')) or len(path) > 4096:
        raise ValueError('路径必须是 JSON Pointer（根节点为空）')
    if not path:
        return value
    for token in path[1:].split('/'):
        import re
        if re.search(r'~(?![01])', token):
            raise ValueError('路径转义无效')
        token = token.replace('~1', '/').replace('~0', '~')
        if isinstance(value, dict) and token in value:
            value = value[token]
        elif isinstance(value, list) and token.isdigit() and str(int(token)) == token and int(token) < len(value):
            value = value[int(token)]
        else:
            raise ValueError('路径不存在: ' + path)
    return value


def validate_config(config):
    if not isinstance(config, dict) or set(config) - {'schema', 'blockOnErrors', 'fieldMapping'}:
        raise ValueError('不支持的记录插件配置字段')
    schema = config.get('schema', {})
    from jsonschema import Draft202012Validator
    Draft202012Validator.check_schema(schema)
    def check(value, depth=0):
        if depth > 64:
            raise ValueError('Schema 嵌套过深')
        if isinstance(value, dict):
            for key, item in value.items():
                if key in {'$ref', '$dynamicRef'} and (not isinstance(item, str) or not item.startswith('#')):
                    raise ValueError('Schema 仅允许本地引用')
                check(item, depth + 1)
        elif isinstance(value, list):
            for item in value:
                check(item, depth + 1)
    check(schema)
    if 'blockOnErrors' in config and not isinstance(config['blockOnErrors'], bool):
        raise ValueError('blockOnErrors 必须为布尔值')
    mapping = config.get('fieldMapping', {})
    if not isinstance(mapping, dict) or any(not isinstance(k, str) or not isinstance(v, str) for k, v in mapping.items()):
        raise ValueError('字段映射须为显示名称到 JSON Pointer 的对象')
    return config


def issues(record, config):
    from jsonschema import Draft202012Validator, FormatChecker
    errors = []
    try:
        mapped = {key: pointer(record, path) for key, path in config.get('fieldMapping', {}).items()} or record
        from referencing import Registry
        from referencing.exceptions import NoSuchResource
        def deny_network(uri):
            raise NoSuchResource(ref=uri)
        validator = Draft202012Validator(config.get('schema', {}), format_checker=FormatChecker(), registry=Registry(retrieve=deny_network))
        for error in validator.iter_errors(mapped):
            errors.append({'path': '/' + '/'.join(str(p).replace('~', '~0').replace('/', '~1') for p in error.absolute_path), 'message': error.message})
            if len(errors) >= 100:
                break
    except (ValueError, KeyError, TypeError) as error:
        errors.append({'path': '', 'message': str(error)})
    return errors


def validate_result(record, result, labels, done, structured, config, require_record_label=True,
                    allow_entities=False, allow_relations=False, result_schema_version=None,
                    entity_labels=None, allow_empty=False, allow_legacy_nodes=False):
    allowed = {'schemaVersion', 'labelId', 'nodes', 'entities', 'relations', 'notes'}
    if not isinstance(result, dict) or set(result) - allowed:
        raise ValueError('结果字段无效')
    if result_schema_version and result.get('schemaVersion') != result_schema_version:
        raise ValueError('结果版本与项目冻结规范不匹配')
    label = result.get('labelId', '')
    if (label and label not in labels) or (require_record_label and done and label not in labels):
        raise ValueError('请选择规范中的整条记录标签')
    notes = result.get('notes', '')
    if not isinstance(notes, str) or len(notes) > 10000:
        raise ValueError('备注无效')
    for name in ('nodes', 'entities', 'relations'):
        if not isinstance(result.get(name, []), list) or len(result.get(name, [])) > 1000:
            raise ValueError('标注列表无效')
    if result.get('nodes') and not allow_legacy_nodes:
        raise ValueError('平台原生记录结果不接受旧式字段标签')
    if result.get('entities') and not allow_entities:
        raise ValueError('当前标注方式不支持实体标注')
    if result.get('relations') and not allow_relations:
        raise ValueError('当前标注方式不支持关系标注')
    node_keys = set()
    for mark in result.get('nodes', []):
        if not isinstance(mark, dict) or set(mark) != {'path', 'labelId'} or mark['labelId'] not in labels:
            raise ValueError('字段标签无效')
        pointer(record, mark['path'])
        key = (mark['path'], mark['labelId'])
        if key in node_keys:
            raise ValueError('重复字段标注')
        node_keys.add(key)
    raw_entity_labels = entity_labels if entity_labels is not None else labels
    allowed_entity_labels = {
        item.get('id') if isinstance(item, dict) else item
        for item in raw_entity_labels
    }
    entities = {}
    node_keys = set()
    for mark in result.get('nodes', []):
        if not allow_legacy_nodes or not isinstance(mark, dict) or set(mark) != {'path', 'labelId'} or mark['labelId'] not in labels:
            raise ValueError('字段标签无效')
        pointer(record, mark['path'])
        key = (mark['path'], mark['labelId'])
        if key in node_keys:
            raise ValueError('重复字段标注')
        node_keys.add(key)
    for entity in result.get('entities', []):
        if not isinstance(entity, dict) or set(entity) != {'id', 'path', 'start', 'end', 'labelId'}:
            raise ValueError('实体字段无效')
        text = pointer(record, entity['path'])
        start, end = entity['start'], entity['end']
        # Offsets are UTF-16 code units to match the browser selection API.
        if not isinstance(text, str) or type(start) is not int or type(end) is not int or not 0 <= start < end <= len(text.encode('utf-16-le')) // 2:
            raise ValueError('实体范围超出文本')
        boundaries = {0}
        offset = 0
        for char in text:
            offset += len(char.encode('utf-16-le')) // 2
            boundaries.add(offset)
        if start not in boundaries or end not in boundaries:
            raise ValueError('实体边界截断字符')
        if not isinstance(entity['id'], str) or not entity['id'] or entity['id'] in entities or entity['labelId'] not in allowed_entity_labels:
            raise ValueError('实体标识或标签无效')
        entities[entity['id']] = entity
    for relation in result.get('relations', []):
        if structured or not isinstance(relation, dict) or set(relation) != {'from', 'to', 'labelId'} or relation['labelId'] not in labels:
            raise ValueError('关系端点或标签无效')
        source, target = relation['from'], relation['to']
        if not isinstance(source, str) or not isinstance(target, str) or not source or not target or source == target:
            raise ValueError('关系端点或标签无效')
        if source not in entities:
            pointer(record, source)
        if target not in entities:
            pointer(record, target)
    if done and not allow_empty:
        if structured and allow_entities and not result.get('entities'):
            raise ValueError('请至少标注一个实体后再完成')
        if not structured and allow_relations and not result.get('relations'):
            raise ValueError('请至少标注一个关系后再完成')
    errors = issues(record, config)
    if done and errors and (config.get('blockOnErrors', False) or not notes.strip()):
        raise ValueError('规则校验未通过：请复核原数据并填写说明；严格模式禁止完成')
    return {'issues': errors}


def validate_ranges(record, result, labels, done, schema, allow_empty=False):
    if not isinstance(result, dict) or set(result) - {'schemaVersion', 'marks', 'notes'} or result.get('schemaVersion') != schema:
        raise ValueError('范围标注结果版本或字段无效')
    marks = result.get('marks')
    if not isinstance(marks, list) or len(marks) > 1000:
        raise ValueError('范围标注列表无效')
    if not isinstance(result.get('notes', ''), str) or len(result.get('notes', '')) > 10000:
        raise ValueError('备注无效')
    ids, targets = set(), set()
    for mark in marks:
        if not isinstance(mark, dict) or set(mark) != {'id', 'scope', 'paths', 'labelId'}:
            raise ValueError('范围标注字段无效')
        identity, scope, paths = mark['id'], mark['scope'], mark['paths']
        if not isinstance(identity, str) or not identity or len(identity) > 200 or identity in ids or mark['labelId'] not in labels:
            raise ValueError('范围标注标识或标签无效')
        if scope not in ('row', 'cells') or not isinstance(paths, list) or len(paths) > 1000:
            raise ValueError('范围标注类型无效')
        if (scope == 'row' and paths) or (scope == 'cells' and not paths):
            raise ValueError('请选择整行或至少一个单元格')
        if any(not isinstance(path, str) for path in paths) or len(set(paths)) != len(paths):
            raise ValueError('单元格路径无效或重复')
        for path in paths:
            # A structured cell is a top-level column, including nested Parquet values.
            if not path.startswith('/') or '/' in path[1:]:
                raise ValueError('单元格路径必须指向表格列')
            pointer(record, path)
        key = (scope, tuple(sorted(paths)))
        if key in targets:
            raise ValueError('同一范围只能有一个标签，请修改已有标注')
        ids.add(identity)
        targets.add(key)
    if done and not allow_empty and not marks:
        raise ValueError('至少标注一个范围后才能完成')
    return {'issues': []}


def run(job, request):
    action = request['action']
    if action == 'recordsSourceView':
        from source_view import source_view
        result = source_view(job / 'source.input', request['sourceName'], request['sourceRow'])
        data = dumps(result)
        if len(data.encode('utf-8')) > MAX_BYTES:
            raise ValueError('原文映射超过大小限制')
        (job / 'source-view.json').write_text(data, encoding='utf-8')
        return {'valid': True}
    if action == 'recordsParse':
        errors, count, size, error_count = [], 0, 0, 0
        with (job / 'records.jsonl').open('w', encoding='utf-8') as output:
            for item in parse_file(job / 'source.input', request['sourceName'], request['structured']):
                if 'error' in item:
                    error_count += 1
                    if len(errors) < 1000:
                        errors.append(item)
                    continue
                count += 1
                if count > MAX_RECORDS:
                    raise ValueError('单次最多 10000 条记录')
                line = dumps(item) + '\n'
                size += len(line.encode('utf-8'))
                if size > MAX_BYTES:
                    raise ValueError('解析后数据超过 64 MiB')
                output.write(line)
        return {'count': count, 'errors': errors, 'errorCount': error_count}
    config = validate_config(request.get('config', {}))
    if action == 'recordsConfig':
        return {'valid': True}
    if action == 'recordsValidate':
        if request.get('rangeResult', False):
            return validate_ranges(request['record'], request['result'], request['labels'], request['done'],
                                   request['resultSchemaVersion'], request.get('allowEmpty', False))
        return validate_result(request['record'], request['result'], request['labels'], request['done'], request['structured'], config,
                               request.get('requireRecordLabel', True), request.get('allowStructuredEntities', False),
                               request.get('allowPathRelations', False), request.get('resultSchemaVersion'),
                               request.get('entityLabels'), request.get('allowEmpty', False),
                               request.get('allowLegacyNodes', False))
    if action == 'recordsIssues':
        return {'issues': issues(request['record'], config)}
    if action == 'recordsParquet':
        import pyarrow as pa
        import pyarrow.parquet as pq
        rows = load_json((job / 'rows.json').read_text(encoding='utf-8'))
        # Preserve ordinary column types; only heterogeneous columns use documented JSON encoding.
        arrays, fields = [], []
        for key in dict.fromkeys(key for row in rows for key in row):
            values = [row.get(key) for row in rows]
            metadata = None
            try:
                column = pa.array(values)
            except (pa.ArrowInvalid, pa.ArrowTypeError):
                column = pa.array([dumps(value) for value in values])
                metadata = {b'tss.encoding': b'json'}
            arrays.append(column)
            fields.append(pa.field(key, column.type, metadata=metadata))
        table = pa.Table.from_arrays(arrays, schema=pa.schema(fields))
        pq.write_table(table, job / 'records.parquet')
        return {'count': len(rows)}
    raise ValueError('未知记录操作')
